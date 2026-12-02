import { Button, Card, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Divider, Radio, RadioGroup } from '@fluentui/react-components';
import type { Desktop } from '../useDesktop';
import { GuardIntervalSetting } from './GuardIntervalSetting';
import { AboutCard } from './AboutCard';

export function SettingsPage({ desktop }: { desktop: Desktop }) {
  const preferences = desktop.view?.client.preferences;
  return <>
    <Card className="settings-card">
      <div className="settings-content">
        <section>
          <h4>关闭窗口时</h4>
          <RadioGroup value={preferences?.closeBehavior || 'exit'}
            onChange={(_, data) => { void desktop.preferences({ closeBehavior: data.value as 'tray' | 'exit' }); }}>
            <Radio value="tray" label="驻留系统托盘，继续运行" disabled={!desktop.view?.trayReady} />
            <Radio value="exit" label="退出程序，停止守护" />
          </RadioGroup>
        </section>
        <Divider />
        <GuardIntervalSetting desktop={desktop} />
      </div>
    </Card>
    <AboutCard desktop={desktop} />
  </>;
}

export function FirstUseDialog({ desktop }: { desktop: Desktop }) {
  return <Dialog open={desktop.notice}><DialogSurface><DialogBody>
    <DialogTitle>后台运行与关闭窗口</DialogTitle>
    <DialogContent><p>关闭窗口时，可以驻留系统托盘，已开启的自动守护会继续运行。托盘菜单中的「退出程序」会停止守护并退出客户端。</p>
      <RadioGroup value={desktop.view?.client.preferences.closeBehavior || 'exit'}
        onChange={(_, data) => { void desktop.preferences({ closeBehavior: data.value as 'tray' | 'exit' }); }}>
        <Radio value="tray" label="驻留系统托盘，继续运行" disabled={!desktop.view?.trayReady} />
        <Radio value="exit" label="退出程序，停止守护" />
      </RadioGroup>
    </DialogContent>
    <DialogActions><Button appearance="primary" disabled={desktop.executing} onClick={() => { void desktop.acknowledge(); }}>知道了</Button></DialogActions>
  </DialogBody></DialogSurface></Dialog>;
}
