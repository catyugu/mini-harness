import { once } from 'node:events';
import type { Socket } from 'node:net';
import type { Worker } from 'node:worker_threads';
import type { IPty } from '@lydell/node-pty';

interface ConptyAgent {
  inSocket: Socket;
  _conoutSocketWorker: { _worker: Worker };
}

/** Releasing a handle that the worker never closes must not keep the process alive. */
const releaseTimeoutMs = 5000;

/** Resolves true when the work has not settled within the bound. */
async function timedOut(work: Promise<unknown>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), ms);
  });
  try {
    return await Promise.race([work.then(() => false), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Release the ConPTY handles that remain after a terminal exits.
 *
 * node-pty 1.2.0-beta.18 reports exit when the bundled conpty.dll closes the
 * output socket, but its public API cannot release the input socket or stop the
 * conout worker thread, and both keep the event loop alive. Delete this module,
 * and `useConptyDll` in terminal.ts, once an upstream release disposes those
 * handles on exit; a pinned dependency is what makes the private fields stable.
 */
export async function releaseConpty(pty: IPty): Promise<void> {
  const agent = (pty as IPty & { _agent: ConptyAgent })._agent;
  const worker = agent?._conoutSocketWorker?._worker;
  if (!agent?.inSocket || !worker)
    throw new Error('node-pty no longer keeps the ConPTY handles this module releases');
  const closed = agent.inSocket.closed ? undefined : once(agent.inSocket, 'close');
  agent.inSocket.destroy();
  await Promise.all([
    closed && timedOut(closed, releaseTimeoutMs),
    timedOut(worker.terminate(), releaseTimeoutMs),
  ]);
}
