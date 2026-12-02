# 开发与构建

Electron 桌面版在 Windows 和 Ubuntu 上使用同一套 React、TypeScript 和 Fluent UI 界面。Electron 主进程管理窗口、托盘和系统集成，通过本机私有管道调用 Rust 核心。核心沿用原有认证协议、存储和网络测试逻辑。

## Windows 开发环境

- Node.js 24 和 npm。
- Rust stable，以及 `x86_64-pc-windows-msvc` 工具链。
- Visual Studio 的 C++ 构建工具与 Windows SDK。

在仓库根目录运行：

```powershell
npm ci
npm run desktop
```

`npm run dev` 仅启动前端开发服务器；认证和桌面接口需要通过 `npm run desktop` 启动完整客户端。

## Ubuntu 开发环境

安装 Node.js 24、Rust stable 和以下系统依赖。在 Ubuntu 20.04 amd64 上构建发布包，以保留 glibc 2.31 的运行基线。

```bash
sudo apt update
sudo apt install build-essential ca-certificates xz-utils dpkg-dev libgtk-3-0 \
  libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 \
  libasound2 libgbm1 gnome-keyring fonts-noto-cjk
npm ci
npm run desktop
```

较新的 Ubuntu 若已将库改名为 `t64`，可安装软件源提供的对应包。Electron 安装包已为 GTK、AT-SPI 和 ALSA 声明两种名称的替代依赖。Ubuntu 托盘需要桌面提供 AppIndicator。

## 旧版回归入口

保留 Tauri 与 egui 的构建入口用于回归测试。Windows 测试旧 Tauri 版需要 WebView2，旧安装包还需要 NSIS。

### Ubuntu 20.04 egui

```bash
sudo apt update
sudo apt install build-essential pkg-config libgtk-3-dev libxdo-dev \
  libdbus-1-dev libayatana-appindicator3-dev dpkg-dev python3 \
  gnome-keyring fonts-noto-cjk xdg-utils libxkbcommon-x11-0 libgl1 libegl1
cargo run --locked --bin zhku-netautoauth-gui
```

兼容版不需要 Node.js 或 WebKitGTK。提供认证、注销、断线守护、加密保存账号、自动登录、守护间隔、托盘及版本检查；使用原有 egui 布局，暂不提供 Tauri 新增的独立「网络测试」页面。窗口通过 X11 / XWayland 运行，隐藏窗口时由托盘线程定时唤醒，保持守护检查。

### Ubuntu 22.04 / 24.04 / 26.04 Tauri 桌面版

安装 Node.js 22+、Rust stable 及系统依赖：

```bash
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev \
  libxdo-dev libdbus-1-dev libayatana-appindicator3-dev librsvg2-dev \
  dpkg-dev python3 gnome-keyring fonts-noto-cjk xdg-utils
npm ci
npm run desktop:tauri
```

Tauri 2 依赖 WebKitGTK 4.1。Ubuntu 20.04 标准仓库未提供该开发包，因此 20.04 使用兼容入口。参考 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)和[最低构建系统要求](https://v2.tauri.app/distribute/appimage/#limitations)。

## 目录结构

| 目录 | 内容 |
| --- | --- |
| `frontend/` | 界面组件、样式、桌面接口调用和前端测试 |
| `desktop/` | Electron 主进程、预加载接口和 Rust 进程管理 |
| `src/bin/zhku-netautoauth-core.rs` | Electron 调用的 Rust 核心入口 |
| `src-tauri/` | 旧版 Tauri 入口和桌面集成 |
| `src/` | 共用 Rust 核心，以及 Ubuntu 20.04 egui 兼容入口 |
| `scripts/` | 发布构建与安装器验证脚本 |
| `installer/` | Windows NSIS 安装流程与 Linux 桌面入口 |
| `.github/workflows/` | 持续检查和 tag 发布流程 |

Ubuntu Electron 安装包沿用原包名 `zhku-netautoauth` 和用户配置目录。Windows Electron 版使用新的安装器附件名称，应用仍读取原有用户目录中的凭据与设置。

## 验证代码

```powershell
cargo fmt --check
cargo clippy --locked --no-default-features --all-targets -- -D warnings
cargo test --locked --no-default-features
npm run check
npm run test:ui
npm run desktop:prepare
npm run test:desktop
```

前端测试在 Windows 使用 Microsoft Edge，在 Linux 默认使用 Playwright Chromium。Ubuntu 20.04 可设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome`，使用本机可运行的 Chrome。Linux 无显示器测试时可执行 `xvfb-run -a dbus-run-session -- npm run test:desktop`。测试数据使用虚构数据或文档保留地址。

Ubuntu 的密钥环往返和隐藏窗口测试还需要：

```bash
sudo apt install xvfb xauth dbus-x11 libgl1-mesa-dri libegl1-mesa libxkbcommon-x11-0
./scripts/test-linux.sh
```

脚本创建独立 D-Bus 会话、临时密钥环和虚拟显示，验证加密保存/读取/删除，以及窗口隐藏后仍有后台更新，不访问真实校园网或用户密钥环。普通 `cargo test` 会跳过这两个需要桌面设施的测试。

## 构建与发布

`npm run desktop:build` 在当前系统构建 Electron 安装包，输出到 `dist/electron/`：

- Windows x64：`ZHKU-NetAutoAuth-Electron-Setup.exe` 安装版和 `ZHKU-NetAutoAuth-Electron.exe` 便携版。
- Ubuntu amd64：`ZHKU-NetAutoAuth-Electron-Ubuntu-amd64.deb` 安装版和 `ZHKU-NetAutoAuth-Electron-Ubuntu-amd64.AppImage` 便携版，均以 Ubuntu 20.04 为构建基线。

下载 AppImage 后可直接执行：

```bash
chmod +x ZHKU-NetAutoAuth-Electron-Ubuntu-amd64.AppImage
./ZHKU-NetAutoAuth-Electron-Ubuntu-amd64.AppImage
```

若桌面环境无法使用 FUSE，可运行 `APPIMAGE_EXTRACT_AND_RUN=1 ./ZHKU-NetAutoAuth-Electron-Ubuntu-amd64.AppImage`。AppImage 与已安装的桌面版共用账号配置和密钥环。

发布工作流复用 Electron 构建，在 Windows 和 Ubuntu 20.04 验证产物，同时用 OpenWrt SDK 生成 LuCI APK。Electron 支持检查更新和打开发布页面，通过下载同格式的新版本手动升级。

过渡期的旧 Windows 客户端由 `scripts/build.ps1` 构建：

```powershell
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
.\scripts\build.ps1 -ReleaseTag "v$version"
```

脚本检查 Rust 核心、Tauri、前端及窗口配置的版本一致性，运行测试，构建 Windows 可执行文件与 NSIS 安装包，并验证安装和卸载流程。

发行文件位于 `dist/`：

- `ZHKU-NetAutoAuth.exe`：便携版。
- `ZHKU-NetAutoAuth-Setup.exe`：安装版。

如需回归测试旧 Ubuntu 界面，可在对应的最低版本 Ubuntu 构建：

```bash
# 在 Ubuntu 20.04 上构建兼容版
./scripts/build-linux.sh compat
# 在 Ubuntu 22.04 上构建完整桌面版
./scripts/build-linux.sh desktop
```

脚本检查版本、运行 Rust 检查与测试、构建 release 程序并用 `dpkg-shlibdeps` 收集实际动态库依赖，生成 `dist/ZHKU-NetAutoAuth-Ubuntu20.04-amd64.deb` 或 `dist/ZHKU-NetAutoAuth-Ubuntu22.04-amd64.deb`。`--version` 验证在加载凭据、GUI 和网络任务之前完成。构建依赖不够旧时脚本会拒绝生成带有错误兼容性标记的发行包；在新系统上进行日常开发可直接使用 `cargo run` / `npm run desktop`。

发布 tag 必须与应用版本匹配。推送 tag 后，Release 工作流构建 Windows 安装版与便携版、Ubuntu DEB 与 AppImage、OpenWrt APK，以及供旧 Windows 客户端升级的 EXE。构建和测试全部通过后，统一上传附件与 `SHA256SUMS`。构建产物保存在 `dist/`，无需纳入 Git。

## 配置与隐私

安装版和便携版共用 `%LOCALAPPDATA%\ZHKU-NetAutoAuth\` 中的配置：`credentials.dat` 保存当前 Windows 用户 DPAPI 加密后的账号信息，`desktop.json` 保存桌面设置。

旧配置目录中的文件会逐项迁移，已有新配置不会被覆盖。旧副本保留用于版本回退，删除凭据时会一并清理。前端不使用浏览器本地存储保存密码。

Linux 配置目录为 `$XDG_DATA_HOME/ZHKU-NetAutoAuth/`，未设置绝对路径时使用 `~/.local/share/ZHKU-NetAutoAuth/`。`credentials.dat` 使用 AES-256-GCM（每次写入独立随机 nonce）加密并原子替换；32 字节随机密钥保存在当前用户的 Secret Service 密钥环中。Windows 继续使用 DPAPI，两个系统的凭据文件不互通。密钥环不可用时不退回明文保存，当前会话仍可手动认证。

Electron 检查更新时按当前运行的安装版或便携版识别附件，并引导用户手动升级。旧 Windows 客户端沿用原有的下载、安装和回滚流程。

日志记录需保留原始诊断信息并脱敏密码；公开截图和日志还需遮挡账号、IP、MAC 等网络标识。文档截图使用示例数据时，应明确标注为示意图。
