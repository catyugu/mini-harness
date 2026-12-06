import { once } from 'node:events';
import type { Socket } from 'node:net';
import type { Worker } from 'node:worker_threads';
import type { IPty } from '@lydell/node-pty';

export async function releaseConpty(pty: IPty): Promise<void> {
  // With the bundled DLL, node-pty 1.2.0-beta.18 reports exit when its output
  // socket closes. Its public API cannot release the remaining JS handles.
  const { inSocket, _conoutSocketWorker } = (
    pty as IPty & {
      _agent: { inSocket: Socket; _conoutSocketWorker: { _worker: Worker } };
    }
  )._agent;
  const closed = inSocket.closed ? undefined : once(inSocket, 'close');
  inSocket.destroy();
  await Promise.all([closed, _conoutSocketWorker._worker.terminate()]);
}
