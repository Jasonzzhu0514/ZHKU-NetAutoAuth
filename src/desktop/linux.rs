use super::Command;
use crate::portal::{State, Status};
use eframe::{CreationContext, egui};
use std::{
    sync::mpsc,
    thread::JoinHandle,
    time::{Duration, Instant},
};
use tray_icon::{
    Icon, TrayIconBuilder,
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
};

enum Update {
    Status(String, bool, bool),
    Stop,
}

pub(super) struct NativeDesktop {
    updates: mpsc::Sender<Update>,
    commands: mpsc::Receiver<Command>,
    thread: Option<JoinHandle<()>>,
    last_status: Option<(String, bool, bool)>,
}

impl NativeDesktop {
    pub fn new(cc: &CreationContext<'_>) -> Result<Self, String> {
        if !crate::linux::tray_available() {
            return Err("桌面未提供系统托盘，关闭窗口将退出；可最小化窗口继续守护".into());
        }
        let (updates, receiver) = mpsc::channel();
        let (sender, commands) = mpsc::channel();
        let (ready, initialized) = mpsc::sync_channel(1);
        let ctx = cc.egui_ctx.clone();
        let thread = std::thread::Builder::new()
            .name("linux-tray".into())
            .spawn(move || {
                if let Err(error) = run(ctx, sender, receiver, &ready) {
                    let _ = ready.send(Err(error));
                }
            })
            .map_err(|_| "无法启动 Linux 系统托盘")?;
        match initialized.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(Self {
                updates,
                commands,
                thread: Some(thread),
                last_status: None,
            }),
            result => {
                let _ = updates.send(Update::Stop);
                Err(result
                    .ok()
                    .and_then(Result::err)
                    .unwrap_or_else(|| "Linux 系统托盘启动超时".into()))
            }
        }
    }

    pub fn take_commands(&self) -> Vec<Command> {
        self.commands.try_iter().collect()
    }

    pub fn sync(&mut self, status: &Status, guarding: bool, background: bool) {
        let network = match status.state {
            State::Online => "已通过认证",
            State::Offline => "尚未认证",
            State::Unknown => "状态待确认",
        };
        let next = (
            format!("{network} · {}", status.region),
            guarding,
            background,
        );
        if self.last_status.as_ref() != Some(&next) {
            let _ = self
                .updates
                .send(Update::Status(next.0.clone(), guarding, background));
            self.last_status = Some(next);
        }
    }
}

fn run(
    ctx: egui::Context,
    sender: mpsc::Sender<Command>,
    updates: mpsc::Receiver<Update>,
    ready: &mpsc::SyncSender<Result<(), String>>,
) -> Result<(), String> {
    // GTK and all tray resources belong to this thread; egui owns the main loop.
    gtk::init().map_err(|_| "无法初始化 GTK，系统托盘不可用")?;
    let menu = Menu::new();
    let network = MenuItem::new("网络：正在查询", false, None);
    let guard = MenuItem::new("自动守护：已停止", false, None);
    let open = MenuItem::new("打开窗口", true, None);
    let exit = MenuItem::new("退出程序", true, None);
    menu.append_items(&[
        &network,
        &guard,
        &PredefinedMenuItem::separator(),
        &open,
        &exit,
    ])
    .map_err(|_| "无法创建系统托盘菜单")?;
    let image = crate::theme::window_icon();
    let icon = Icon::from_rgba(image.rgba, image.width, image.height)
        .map_err(|_| "无法生成系统托盘图标")?;
    let _tray = TrayIconBuilder::new()
        .with_icon(icon)
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(true)
        .build()
        .map_err(|_| "无法创建 Linux 系统托盘")?;
    let _ = ready.send(Ok(()));
    let mut background = false;
    let mut wake = Instant::now();
    loop {
        while gtk::events_pending() {
            gtk::main_iteration_do(false);
        }
        for event in MenuEvent::receiver().try_iter() {
            let command = if event.id == *open.id() {
                Some(Command::Show)
            } else if event.id == *exit.id() {
                Some(Command::Exit)
            } else {
                None
            };
            if let Some(command) = command {
                let _ = sender.send(command);
                ctx.request_repaint();
            }
        }
        match updates.recv_timeout(Duration::from_millis(50)) {
            Ok(Update::Status(label, guarding, hidden)) => {
                network.set_text(format!("网络：{label}"));
                guard.set_text(if guarding {
                    "自动守护：运行中"
                } else {
                    "自动守护：已停止"
                });
                background = hidden;
            }
            Ok(Update::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if background && wake.elapsed() >= Duration::from_secs(1) {
            ctx.request_repaint();
            wake = Instant::now();
        }
    }
    Ok(())
}

impl Drop for NativeDesktop {
    fn drop(&mut self) {
        let _ = self.updates.send(Update::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    struct Probe {
        native: NativeDesktop,
        started: Instant,
        frames: Arc<AtomicUsize>,
    }

    impl eframe::App for Probe {
        fn update(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
            if self.frames.fetch_add(1, Ordering::Relaxed) == 0 {
                self.native
                    .sync(&Status::unknown("测试区域", "测试状态"), false, true);
                ctx.send_viewport_cmd(egui::ViewportCommand::Visible(false));
            }
            if self.started.elapsed() >= Duration::from_millis(2500) {
                ctx.send_viewport_cmd(egui::ViewportCommand::Visible(true));
                ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            }
        }
    }

    #[test]
    #[ignore = "requires Xvfb and a private D-Bus session"]
    fn hidden_linux_window_keeps_receiving_updates() {
        // Reserve a tray host name on the test bus; no real desktop is touched.
        let connection = dbus::blocking::Connection::new_session().unwrap();
        connection
            .request_name("org.kde.StatusNotifierWatcher", false, false, true)
            .unwrap();
        let frames = Arc::new(AtomicUsize::new(0));
        let observed = frames.clone();
        let options = eframe::NativeOptions {
            event_loop_builder: Some(Box::new(|builder| {
                use winit::platform::x11::EventLoopBuilderExtX11;
                builder.with_x11().with_any_thread(true);
            })),
            ..Default::default()
        };
        eframe::run_native(
            "ZHKU background test",
            options,
            Box::new(move |cc| {
                Ok(Box::new(Probe {
                    native: NativeDesktop::new(cc)?,
                    started: Instant::now(),
                    frames,
                }))
            }),
        )
        .unwrap();
        assert!(observed.load(Ordering::Relaxed) >= 3);
    }
}
