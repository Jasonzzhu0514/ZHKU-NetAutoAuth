import { build, Platform } from 'electron-builder';

if (!['win32', 'linux'].includes(process.platform) || process.arch !== 'x64') {
  throw new Error('当前发布脚本只支持 Windows x64 和 Ubuntu amd64');
}
process.env.CORE_SUFFIX = process.platform === 'win32' ? '.exe' : '';
const platform = process.platform === 'win32' ? Platform.WINDOWS : Platform.LINUX;
await build({
  targets: platform.createTarget(),
  config: 'electron-builder.json',
  publish: 'never',
});
