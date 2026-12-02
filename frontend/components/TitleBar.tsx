import { isDesktop, onWindowChanged, windowAction } from '../desktopBridge';
import { DismissRegular, SquareMultipleRegular, SquareRegular, SubtractRegular, Wifi1Regular } from '@fluentui/react-icons';
import { useEffect, useState } from 'react';
import type { Desktop } from '../useDesktop';

export function TitleBar({ desktop }: { desktop: Desktop }) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    const update = () => { void windowAction('isMaximized').then((value) => { if (alive) setMaximized(value === true); }).catch(() => {}); };
    update();
    const subscription = onWindowChanged(update);
    return () => { alive = false; void subscription.then((unlisten) => unlisten()); };
  }, []);
  const control = (action: 'minimize' | 'toggleMaximize' | 'close') => {
    if (isDesktop()) void windowAction(action).catch((error) => desktop.setError(String(error)));
  };
  return <div className="window-titlebar">
    <div className="window-drag-area" data-tauri-drag-region>
      <Wifi1Regular /><span>ZHKU-NetAutoAuth</span>
    </div>
    <div className="window-controls">
      <button aria-label="最小化窗口" title="最小化" onClick={() => control('minimize')}><SubtractRegular /></button>
      <button aria-label={maximized ? '还原窗口' : '最大化窗口'} title={maximized ? '还原' : '最大化'}
        onClick={() => control('toggleMaximize')}>{maximized ? <SquareMultipleRegular /> : <SquareRegular />}</button>
      <button className="window-close" aria-label="关闭窗口" title="关闭" onClick={() => control('close')}><DismissRegular /></button>
    </div>
  </div>;
}
