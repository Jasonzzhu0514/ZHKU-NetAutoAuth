// The Electron main process owns this worker and communicates over private pipes.
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, Write},
    sync::mpsc::{self, RecvTimeoutError},
    time::Duration,
};
use zhku_netautoauth_gui::{
    client::{AccountInput, Action, Client, DesktopPreferences},
    network_tests, updater,
};

#[derive(Deserialize)]
struct Request {
    id: u64,
    #[serde(flatten)]
    command: Command,
}

#[derive(Deserialize)]
#[serde(tag = "command", content = "args", rename_all = "snake_case")]
enum Command {
    Snapshot,
    TrayAvailable,
    Credentials,
    SaveAccount {
        account: AccountInput,
    },
    PersistAccount,
    RestoreAccount,
    DeleteAccount,
    NetworkAction {
        action: String,
    },
    SetGuard {
        enabled: bool,
    },
    SavePreferences {
        preferences: DesktopPreferences,
    },
    GetLogs {
        after: u64,
    },
    ClearLogs,
    CheckUpdates,
    OpenReleasePage,
    OpenAuthenticationPage,
    OpenProjectPage {
        target: String,
    },
    NetworkTestsSnapshot,
    NetworkTestsAction {
        action: String,
        id: Option<u64>,
        name: Option<String>,
        url: Option<String>,
    },
}

struct Core {
    client: Client,
    updates: updater::Service,
    tests: network_tests::Service,
}

impl Core {
    fn new() -> Self {
        let mut core = Self {
            client: Client::default(),
            updates: updater::Service::default(),
            tests: network_tests::Service::default(),
        };
        core.client.initialize(false);
        core.updates
            .initialize_electron(std::env::args_os().any(|arg| arg == "--portable"));
        core.tests.initialize();
        core
    }

    fn handle(&mut self, command: Command) -> Result<Value, String> {
        let result = match command {
            Command::Snapshot => json!({
                "client": self.client.snapshot(),
                "updater": self.updates.snapshot(),
            }),
            Command::TrayAvailable => {
                #[cfg(target_os = "linux")]
                {
                    json!(zhku_netautoauth_gui::linux::tray_available())
                }
                #[cfg(not(target_os = "linux"))]
                {
                    json!(true)
                }
            }
            Command::Credentials => json!(self.client.account()),
            Command::SaveAccount { account } => json!(self.client.set_account(account)?),
            Command::PersistAccount => json!(self.client.persist_account()?),
            Command::RestoreAccount => json!(self.client.restore_account()?),
            Command::DeleteAccount => json!(self.client.forget_account()?),
            Command::NetworkAction { action } => {
                let selected = match action.as_str() {
                    "check" => Action::Check,
                    "login" => Action::Login,
                    "logout" => Action::Logout,
                    _ => return Err("不支持的网络操作".into()),
                };
                json!(self.client.launch(selected)?)
            }
            Command::SetGuard { enabled } => json!(self.client.set_guard(enabled)?),
            Command::SavePreferences { preferences } => {
                json!(self.client.set_preferences(preferences)?)
            }
            Command::GetLogs { after } => json!(self.client.logs_after(after)),
            Command::ClearLogs => {
                self.client.clear_logs();
                Value::Null
            }
            Command::CheckUpdates => json!(self.updates.check()?),
            Command::OpenReleasePage => json!(self.updates.release_page()),
            Command::OpenAuthenticationPage => json!(
                self.client
                    .authentication_page()
                    .ok_or("请先刷新状态，确定所在区域")?
            ),
            Command::OpenProjectPage { target } => json!(updater::project_page(&target)?),
            Command::NetworkTestsSnapshot => json!(self.tests.snapshot()),
            Command::NetworkTestsAction {
                action,
                id,
                name,
                url,
            } => {
                match action.as_str() {
                    "test" => self.tests.start(id)?,
                    "add" => self.tests.add(
                        name.as_deref().ok_or("请输入网站名称")?,
                        url.as_deref().ok_or("请输入网址")?,
                    )?,
                    "remove" => self.tests.remove(id.ok_or("请选择网站")?)?,
                    _ => return Err("不支持的网站测试操作".into()),
                }
                json!(self.tests.snapshot())
            }
        };
        Ok(result)
    }

    fn tick(&mut self, output: &mut impl Write) -> io::Result<()> {
        self.client.tick();
        if self.client.take_changed() {
            write_message(
                output,
                json!({"event":"client-state","payload":self.client.snapshot()}),
            )?;
        }
        self.updates
            .automatic_check(self.client.auto_check_updates(), self.client.online());
        if self.updates.poll() {
            write_message(
                output,
                json!({"event":"updates-state","payload":self.updates.snapshot()}),
            )?;
        }
        if self.tests.poll() {
            write_message(
                output,
                json!({"event":"network-test-state","payload":self.tests.snapshot()}),
            )?;
        }
        Ok(())
    }
}

fn write_message(output: &mut impl Write, value: Value) -> io::Result<()> {
    serde_json::to_writer(&mut *output, &value)?;
    writeln!(output)?;
    output.flush()
}

fn main() -> io::Result<()> {
    if std::env::args_os().any(|arg| arg == "--version") {
        println!("ZHKU-NetAutoAuth {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    let (send, recv) = mpsc::sync_channel::<String>(16);
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if line.len() > 64 * 1024 || send.send(line).is_err() {
                break;
            }
        }
    });
    let mut core = Core::new();
    let mut output = io::stdout().lock();
    loop {
        match recv.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => {
                let parsed = serde_json::from_str::<Value>(&line).ok();
                if let Some(value) = parsed
                    && let Some(id) = value["id"].as_u64()
                {
                    let response = match serde_json::from_value::<Request>(value) {
                        Ok(request) => match core.handle(request.command) {
                            Ok(result) => json!({"id":request.id,"result":result}),
                            Err(error) => json!({"id":request.id,"error":error}),
                        },
                        Err(_) => json!({"id":id,"error":"无效的桌面请求"}),
                    };
                    write_message(&mut output, response)?;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        core.tick(&mut output)?;
    }
    Ok(())
}
