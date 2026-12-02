import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const directory = await mkdtemp(join(tmpdir(), 'zhku-electron-smoke-'));
const platformData = join(directory, 'data');
const executablePath = process.env.ZHKU_ELECTRON_SMOKE_EXECUTABLE;
const env = {
  ...process.env,
  APPDATA: platformData,
  LOCALAPPDATA: platformData,
  XDG_CONFIG_HOME: join(directory, 'config'),
  XDG_DATA_HOME: platformData,
};
let app;
try {
  app = await electron.launch({
    executablePath,
    args: executablePath ? [] : ['.'],
    // CI's Linux build container runs as root. Test normal launches with Chromium's sandbox.
    chromiumSandbox: process.platform === 'linux' && process.getuid() !== 0,
    env,
  });
  const page = await app.firstWindow();
  await page.waitForFunction(async () => {
    const snapshot = await window.zhkuDesktop?.invoke('snapshot');
    return !!snapshot?.client && !snapshot.client.busy;
  });
  const firstUse = page.getByRole('button', { name: '知道了' });
  await firstUse.waitFor({ timeout: 3000 }).catch(() => {});
  if (await firstUse.isVisible()) {
    await firstUse.click();
    await firstUse.waitFor({ state: 'hidden' });
  }
  await page.getByRole('button', { name: '刷新状态' }).waitFor();
  const result = await page.evaluate(async () => ({
    snapshot: await window.zhkuDesktop.invoke('snapshot'),
    isolated: typeof window.require === 'undefined' && typeof window.process === 'undefined',
    tests: await window.zhkuDesktop.invoke('network_tests_snapshot'),
  }));
  assert.equal(result.isolated, true);
  assert.equal(result.snapshot.updater.installSupported, false);
  assert.equal(result.snapshot.updater.version, await app.evaluate(({ app }) => app.getVersion()));
  if (process.env.ZHKU_ELECTRON_SMOKE_EDITION) {
    assert.equal(result.snapshot.updater.edition, process.env.ZHKU_ELECTRON_SMOKE_EDITION);
  }
  assert.ok(result.tests.entries.length);
  const verifyTray = process.env.ZHKU_ELECTRON_SMOKE_TRAY === '1';
  if (verifyTray) assert.equal(result.snapshot.trayReady, true);
  if (process.platform === 'win32' || process.env.ZHKU_ELECTRON_SMOKE_KEYRING === '1') {
    const account = { username: 'test-account', password: 'test-only-password', rememberPassword: true, autoLogin: false };
    const warning = await page.evaluate(account => window.zhkuDesktop.invoke('save_account', { account }), account);
    assert.equal(warning, null);
    const saved = await readFile(join(platformData, 'ZHKU-NetAutoAuth', 'credentials.dat'));
    assert.equal(saved.includes(account.password), false);
    const restored = await page.evaluate(() => window.zhkuDesktop.invoke('restore_account'));
    assert.deepEqual(restored, account);
    await page.evaluate(() => window.zhkuDesktop.invoke('delete_account'));
  }
  await page.evaluate(async verifyTray => {
    const state = await window.zhkuDesktop.invoke('snapshot');
    await window.zhkuDesktop.invoke('save_preferences', {
      preferences: { ...state.client.preferences, noticeAcknowledged: true, guardIntervalSeconds: 45,
        closeBehavior: verifyTray ? 'tray' : 'exit' },
    });
  }, verifyTray);
  const preferences = JSON.parse(await readFile(join(platformData, 'ZHKU-NetAutoAuth', 'desktop.json'), 'utf8'));
  assert.equal(preferences.guard_interval_seconds, 45);
  await page.evaluate(() => window.zhkuDesktop.invoke('copy_text', { text: 'clipboard verification' }));
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'clipboard verification');
  await page.evaluate(async () => {
    let rejected = false;
    try { await window.zhkuDesktop.invoke('arbitrary'); } catch { rejected = true; }
    if (!rejected) throw new Error('unexpected command was accepted');
  });
  await page.screenshot({ path: process.env.ZHKU_ELECTRON_SMOKE_SCREENSHOT || join(directory, 'screen.png') });
  if (verifyTray) {
    await page.getByRole('button', { name: '关闭窗口' }).click();
    for (let i = 0; i < 40 && await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()); i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
    const hidden = await page.evaluate(() => window.zhkuDesktop.invoke('snapshot'));
    assert.equal(hidden.trayReady, true);
  }
  console.log('Electron 窗口、Rust 响应、渲染进程隔离、网站测试及偏好写入已验证');
} finally {
  try { if (app) await app.close(); }
  finally { await rm(directory, { recursive: true, force: true }); }
}
