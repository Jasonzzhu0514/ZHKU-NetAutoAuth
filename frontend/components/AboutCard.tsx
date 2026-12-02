import { invoke } from '../desktopBridge';
import { Button, Card, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, ProgressBar, Switch } from '@fluentui/react-components';
import { ArrowDownloadRegular, ArrowSyncRegular, StarRegular } from '@fluentui/react-icons';
import { useState } from 'react';
import license from '../../LICENSE?raw';
import type { Desktop } from '../useDesktop';

export function AboutCard({ desktop }: { desktop: Desktop }) {
  const [showLicense, setShowLicense] = useState(false);
  const [confirmInstall, setConfirmInstall] = useState(false);
  const update = desktop.view?.updater;
  const autoCheck = desktop.view?.client.preferences.autoCheckUpdates ?? false;
  const disabled = !desktop.ready || desktop.executing;
  const open = (target: 'home' | 'issues') => {
    void desktop.run(() => invoke('open_project_page', { target }));
  };
  return <section className="about-section" aria-labelledby="about-title">
    <h3 id="about-title">关于</h3>
    <Card className="about-card">
      <div className="about-block">
        <div className="about-row">
          <div className="about-identity">
            <strong>ZHKU-NetAutoAuth</strong>
            {update && <span>v{update.version} · {update.edition}</span>}
          </div>
          <Button icon={<ArrowSyncRegular />} disabled={disabled || update?.busy}
            onClick={() => { void desktop.run(() => invoke('check_updates')); }}>检查更新</Button>
        </div>
        {update && <p className={`update-message ${update.failed ? 'error-text' : ''}`} role="status">{update.message}</p>}
        {update?.downloading && <div className="download-progress">
          <ProgressBar aria-label="更新下载进度" value={update.bytes} max={update.release?.size || 1} />
          <span>{Math.min(100, Math.floor(update.bytes / (update.release?.size || 1) * 100))}%</span>
        </div>}
        {update?.downloading && <div className="update-actions">
          <Button onClick={() => { void desktop.run(() => invoke('cancel_update')); }}>取消下载</Button>
        </div>}
        {!update?.downloading && update?.installSupported && update.release && <div className="update-actions">
          {update.prepared
            ? <Button appearance="primary" onClick={() => setConfirmInstall(true)}>安装并重启</Button>
            : <Button appearance="primary" icon={<ArrowDownloadRegular />} disabled={update.busy}
              onClick={() => { void desktop.run(() => invoke('download_update')); }}>下载更新</Button>}
        </div>}
        {update?.release && <>
          {!update.installSupported && <p className="update-message">请从发布页面下载与当前版本类型对应的文件后更新。</p>}
          <div className="release-notes"><strong>v{update.release.version} 更新说明</strong><p>{update.release.notes}</p></div>
        </>}
      </div>
      <div className="about-row about-block">
        <div>
          <strong id="about-auto-check">自动检查更新</strong>
          <p className="update-message" id="about-auto-check-help">启动后首次确认校园网已认证时检查</p>
        </div>
        <Switch checked={autoCheck} disabled={disabled} aria-labelledby="about-auto-check" aria-describedby="about-auto-check-help"
          onChange={(_, data) => { void desktop.preferences({ autoCheckUpdates: data.checked }); }} />
      </div>
      <div className="about-row about-block">
        <strong>支持项目</strong>
        <Button className="about-star" appearance="subtle" icon={<StarRegular />} disabled={disabled}
          onClick={() => open('home')}>在 GitHub 加星</Button>
      </div>
      <div className="about-links about-block">
        <Button appearance="subtle" size="small" disabled={disabled}
          onClick={() => { void desktop.run(() => invoke('open_release_page')); }}>发布页面</Button>
        <Button appearance="subtle" size="small" disabled={disabled} onClick={() => open('issues')}>反馈问题</Button>
        <Button appearance="subtle" size="small" onClick={() => setShowLicense(true)}>许可证：MIT</Button>
      </div>
    </Card>
    <Dialog open={showLicense} onOpenChange={(_, data) => setShowLicense(data.open)}>
      <DialogSurface><DialogBody>
        <DialogTitle>MIT 许可证</DialogTitle>
        <DialogContent><pre className="license-text">{license}</pre></DialogContent>
        <DialogActions><Button onClick={() => setShowLicense(false)}>关闭</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
    <Dialog open={confirmInstall} onOpenChange={(_, data) => setConfirmInstall(data.open)}>
      <DialogSurface><DialogBody>
        <DialogTitle>安装更新并重启？</DialogTitle>
        <DialogContent>升级期间会暂时停止守护，不会注销校园网。现有配置会保留，未记住的密码需要重新输入。</DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmInstall(false)}>取消</Button>
          <Button appearance="primary" onClick={() => { setConfirmInstall(false); void desktop.install(); }}>确认安装</Button>
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
