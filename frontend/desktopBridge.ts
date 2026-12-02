import { invoke as tauriInvoke, isTauri } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

export type UnlistenFn = () => void;
type WindowAction = 'isMaximized' | 'minimize' | 'toggleMaximize' | 'close';

declare global {
  interface Window {
    zhkuDesktop?: {
      invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
      subscribe: (event: string, receive: (payload: unknown) => void) => UnlistenFn;
      windowAction: (action: WindowAction) => Promise<unknown>;
    };
  }
}

export const isDesktop = () => !!window.zhkuDesktop || isTauri();

export function invoke<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T> {
  return window.zhkuDesktop
    ? window.zhkuDesktop.invoke(command, args) as Promise<T>
    : tauriInvoke<T>(command, args);
}

export async function listen<T>(event: string, receive: (message: { payload: T }) => void): Promise<UnlistenFn> {
  return window.zhkuDesktop
    ? window.zhkuDesktop.subscribe(event, payload => receive({ payload: payload as T }))
    : tauriListen<T>(event, receive);
}

export function windowAction(action: WindowAction): Promise<unknown> {
  return window.zhkuDesktop?.windowAction(action) ?? getCurrentWindow()[action]();
}

export function onWindowChanged(receive: () => void): Promise<UnlistenFn> {
  return window.zhkuDesktop
    ? listen('window-changed', receive)
    : getCurrentWindow().onResized(receive);
}

export async function copyText(text: string): Promise<void> {
  if (window.zhkuDesktop) await invoke('copy_text', { text });
  else await navigator.clipboard.writeText(text);
}
