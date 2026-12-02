import { contextBridge, ipcRenderer } from 'electron';

const events = new Set([
  'client-state', 'updates-state', 'network-test-state', 'window-hidden',
  'show-notice', 'request-close', 'window-changed', 'core-error',
]);

contextBridge.exposeInMainWorld('zhkuDesktop', {
  invoke: (command: string, args?: Record<string, unknown>) =>
    ipcRenderer.invoke('desktop:invoke', command, args),
  windowAction: (action: string) => ipcRenderer.invoke('desktop:window', action),
  subscribe(event: string, receive: (payload: unknown) => void) {
    if (!events.has(event)) throw new Error('不支持的桌面事件');
    const channel = 'desktop:event:' + event;
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => receive(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.off(channel, listener);
  },
});
