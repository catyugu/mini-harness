import { Service } from 'mini-harness/cordis';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { UpgradeHandler } from './routes.ts';
import { RequestWork } from './request-work.ts';

export class Upgrades {
  private readonly admission = new AbortController();
  private readonly entries = new Map<
    string,
    { handler: UpgradeHandler; work: RequestWork; lifetime: AbortSignal }
  >();

  register(path: string, handler: UpgradeHandler) {
    const caller = Service.caller(this);
    return caller.effect(() => {
      this.admission.signal.throwIfAborted();
      if (this.entries.has(path)) throw new Error('Duplicate WebSocket path: ' + path);
      const entry = { handler, work: new RequestWork(), lifetime: caller.fiber.signal };
      this.entries.set(path, entry);
      return async () => {
        if (this.entries.get(path) === entry) this.entries.delete(path);
        await entry.work.close();
      };
    });
  }

  close() {
    this.admission.abort();
  }

  async drain() {
    await Promise.all([...this.entries.values()].map(({ work }) => work.close()));
  }

  dispatch(path: string, request: IncomingMessage, socket: Duplex, head: Buffer) {
    const entry = this.entries.get(path);
    if (!entry || entry.lifetime.aborted || this.admission.signal.aborted) return false;
    const connection = new AbortController();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, connection.signal, this.admission.signal]);
    const cancel = () => {
      socket.destroy();
    };
    signal.addEventListener('abort', cancel, { once: true });
    socket.once('close', () => {
      signal.removeEventListener('abort', cancel);
      connection.abort();
    });
    socket.on('error', () => socket.destroy());
    void entry.work
      .run(controller, () => {
        signal.throwIfAborted();
        entry.lifetime.throwIfAborted();
        return entry.handler(request, socket, head, signal);
      })
      .catch(() => {
        socket.destroy();
      });
    return true;
  }
}
