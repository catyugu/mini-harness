import type { Context } from '@mini-harness/cordis';
import type { WorkspaceFileScope } from './shared.ts';

export interface FileTreePort {
  open(path: string, scope: WorkspaceFileScope): void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniFileTree: FileTreePort;
  }
}

/** Read the current opener on each use; never retain a replaced plugin. */
export function observeOpener<K extends string & keyof Context>(ctx: Context, name: K) {
  return {
    getSnapshot: () => ctx.get(name),
    subscribe: (notify: () => void) =>
      ctx.on('internal/service', (key) => {
        if (key === name) notify();
      }),
  };
}

export const workspaceDirectories = (ctx: Context) => observeOpener(ctx, 'miniFileTree');
