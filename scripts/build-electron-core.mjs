import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const mode = process.argv.includes('--release') ? 'release' : 'debug';
const bin = 'zhku-netautoauth-core';
const filename = bin + (process.platform === 'win32' ? '.exe' : '');
const target = join(root, 'target');
const staged = join(root, 'build', 'core');
const build = spawnSync('cargo', [
  'build', '--locked', '--no-default-features', '--bin', bin,
  '--target-dir', target, ...(mode === 'release' ? ['--release'] : []),
], { cwd: root, stdio: 'inherit' });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

mkdirSync(staged, { recursive: true });
const executable = join(staged, filename);
copyFileSync(join(target, mode, filename), executable);
if (process.platform !== 'win32') chmodSync(executable, 0o755);
