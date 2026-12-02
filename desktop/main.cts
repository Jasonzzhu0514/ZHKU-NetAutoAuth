import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, session, shell, Tray } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CoreProcess } from './core.cjs';

// The Linux UI does not need GPU acceleration, which can fail to load Mesa drivers in Chromium's sandbox.
if (process.platform === 'linux') app.disableHardwareAcceleration();

const commands = new Set([
  'snapshot', 'credentials', 'save_account', 'persist_account', 'restore_account',
  'delete_account', 'network_action', 'set_guard', 'save_preferences', 'get_logs', 'clear_logs',
  'check_updates', 'open_release_page', 'open_authentication_page', 'open_project_page',
  'network_tests_snapshot', 'network_tests_action',
]);
const events = new Set(['client-state', 'updates-state', 'network-test-state']);
const externalCommands = new Set(['open_release_page', 'open_authentication_page', 'open_project_page']);
const authenticationPages = new Set(['http://10.255.255.254/a79.htm', 'http://192.16.99.5/']);

let window: BrowserWindow | undefined;
let core: CoreProcess;
let tray: Tray | undefined;
let quitting = false;
let frontendReady = false;
let requestingClose = false;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let trayLabel = '网络：状态待确认';
let guarding = false;

function emit(event: string, payload?: unknown) {
  if (window && !window.isDestroyed()) window.webContents.send('desktop:event:' + event, payload);
}

function showWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function updateTray() {
  if (!tray) return;
  const guard = guarding ? '守护运行中' : '守护已停止';
  tray.setToolTip('ZHKU-NetAutoAuth · ' + trayLabel + ' · ' + guard);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: trayLabel, enabled: false },
    { label: '自动守护：' + guard, enabled: false },
    { type: 'separator' },
    { label: '打开窗口', click: showWindow },
    { label: '退出程序', click: () => { tray?.destroy(); tray = undefined; window?.close(); } },
  ]));
}

function openExternal(command: string, target: unknown): Promise<void> {
  if (typeof target !== 'string') throw new Error('链接无效');
  const url = new URL(target);
  if (command === 'open_authentication_page') {
    if (!authenticationPages.has(url.href)) throw new Error('不支持的认证页面');
  } else if (url.origin !== 'https://github.com' || url.username || url.password ||
    !/^\/Jasonzzhu0514\/ZHKU-NetAutoAuth(?:\/issues|\/releases(?:\/tag\/v\d+\.\d+\.\d+)?)?$/.test(url.pathname)) {
    throw new Error('不支持的项目页面');
  }
  return shell.openExternal(url.href);
}

type CoreView = {
  client: { preferences: { noticeAcknowledged: boolean; closeBehavior: string } };
};

function closeHandled() {
  requestingClose = false;
  clearTimeout(closeTimer);
}

async function start() {
  const root = app.getAppPath();
  const renderer = join(root, 'web-dist', 'index.html');
  const rendererUrl = pathToFileURL(renderer).href;
  const icon = nativeImage.createFromPath(join(root, 'src-tauri', 'icons', 'icon.png'));
  const coreName = 'zhku-netautoauth-core' + (process.platform === 'win32' ? '.exe' : '');
  const executable = join(app.isPackaged ? process.resourcesPath : join(root, 'build', 'core'), coreName);
  const portable = app.isPackaged && (process.platform === 'win32'
    ? !!process.env.PORTABLE_EXECUTABLE_FILE : !!process.env.APPIMAGE);

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    title: 'ZHKU-NetAutoAuth', width: 1000, height: 680, minWidth: 520, minHeight: 580,
    frame: false, backgroundColor: '#202020', icon,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('close', event => {
    if (quitting || !frontendReady || !window || window.webContents.isCrashed()) return;
    event.preventDefault();
    if (requestingClose) return;
    requestingClose = true;
    closeTimer = setTimeout(() => { if (requestingClose) app.quit(); }, 15_000);
    emit('request-close');
  });
  window.on('maximize', () => emit('window-changed'));
  window.on('unmaximize', () => emit('window-changed'));
  window.on('blur', () => emit('window-hidden'));

  core = new CoreProcess(executable, portable ? ['--portable'] : [], (event, payload) => {
    if (!events.has(event)) return;
    if (event === 'client-state' && payload && typeof payload === 'object') {
      const state = payload as { guarding?: boolean; network?: { state?: string } };
      const network = state.network?.state;
      const nextLabel = network === 'online' ? '网络：已通过认证'
        : network === 'offline' ? '网络：尚未认证' : '网络：状态待确认';
      if (nextLabel !== trayLabel || guarding !== !!state.guarding) {
        trayLabel = nextLabel;
        guarding = !!state.guarding;
        updateTray();
      }
    }
    emit(event, payload);
  }, error => {
    frontendReady = false;
    emit('core-error', error.message);
  });

  if (process.platform !== 'linux' || await core.request('tray_available').catch(() => false)) {
    try {
      tray = new Tray(icon.resize({ width: 32, height: 32 }));
      tray.on('double-click', showWindow);
      tray.on('click', showWindow);
      updateTray();
    } catch {
      tray?.destroy();
      tray = undefined;
    }
  }

  function verifySender(event: Electron.IpcMainInvokeEvent) {
    if (!window || event.sender !== window.webContents || event.senderFrame?.parent ||
      event.senderFrame?.url !== rendererUrl) throw new Error('桌面请求来源无效');
  }

  ipcMain.handle('desktop:invoke', async (event, command: string, args?: Record<string, unknown>) => {
    verifySender(event);
    if (command === 'frontend_ready') { frontendReady = true; return; }
    if (command === 'copy_text') {
      if (typeof args?.text !== 'string') throw new Error('无效的剪贴板内容');
      clipboard.writeText(args.text);
      return;
    }
    if (command === 'close_window') {
      try {
        const result = await core.request('snapshot').catch(() => null) as CoreView | null;
        const preferences = result?.client.preferences;
        if (tray && preferences && !preferences.noticeAcknowledged) emit('show-notice');
        else if (tray && preferences?.closeBehavior === 'tray') {
          emit('window-hidden');
          window?.hide();
        } else app.quit();
      } finally {
        closeHandled();
      }
      return;
    }
    if (!commands.has(command)) throw new Error('不支持的桌面操作');
    const result = await core.request(command, args);
    if (command === 'snapshot') return { ...(result as CoreView), trayReady: !!tray };
    if (externalCommands.has(command)) return openExternal(command, result);
    return result;
  });

  ipcMain.handle('desktop:window', (event, action: string) => {
    verifySender(event);
    if (!window) return;
    if (action === 'isMaximized') return window.isMaximized();
    if (action === 'minimize') window.minimize();
    else if (action === 'toggleMaximize') {
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    } else if (action === 'close') window.close();
    else throw new Error('不支持的窗口操作');
  });

  await window.loadFile(renderer);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => { quitting = true; closeHandled(); core?.close(); });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(start).catch(error => { console.error(error); app.exit(1); });
}
