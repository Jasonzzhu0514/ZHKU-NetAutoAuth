import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

export class CoreProcess {
  private readonly child: ChildProcessByStdio<Writable, Readable, null>;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  private failure: Error | undefined;

  constructor(executable: string, args: string[], onEvent: (name: string, payload: unknown) => void,
    onFailure: (error: Error) => void) {
    this.child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const fail = (message: string) => {
      if (this.failure) return;
      this.failure = new Error(message);
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timeout);
        entry.reject(this.failure);
      }
      this.pending.clear();
      onFailure(this.failure);
    };
    this.child.on('error', () => fail('无法启动认证服务'));
    this.child.stdin.on('error', () => fail('认证服务连接已关闭'));
    this.child.on('exit', () => fail('认证服务已退出，请重新启动客户端'));
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', line => {
      try {
        const { id, result, error, event, payload } = JSON.parse(line);
        if (typeof event === 'string') { onEvent(event, payload); return; }
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        clearTimeout(entry.timeout);
        if (typeof error === 'string') entry.reject(new Error(error));
        else entry.resolve(result);
      } catch {
        fail('认证服务返回了无效数据');
        this.child.kill();
      }
    });
  }

  request(command: string, args?: Record<string, unknown>): Promise<unknown> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.pending.size >= 32) return Promise.reject(new Error('认证服务繁忙，请稍后重试'));
    const id = ++this.nextId;
    const line = JSON.stringify({ id, command, args: args && Object.keys(args).length ? args : undefined });
    if (Buffer.byteLength(line) > 60 * 1024) return Promise.reject(new Error('桌面请求过大'));
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('认证服务响应超时'));
      }, 15_000);
      this.pending.set(id, { resolve, reject, timeout });
      this.child.stdin.write(line + '\n');
    });
  }

  close() {
    this.child.stdin.end();
    const terminate = setTimeout(() => this.child.kill(), 1000);
    terminate.unref();
  }
}
