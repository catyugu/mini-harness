import {
  createTestHome,
  fixtureProfileFile,
  scopeComposition,
  MiniHarnessRuntime,
  sendRun,
} from '@mini-harness/test-support';

import { readProfile } from '@mini-harness/cordis-include';
import { scopeDeclarations } from './scope-declarations.ts';

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

test(
  'a run waits for scoped composition while another scope can be removed',
  { timeout: 10000 },
  async (t) => {
    const { promise: entered, resolve: enter } = Promise.withResolvers<void>();
    const { promise: hold, resolve: release } = Promise.withResolvers<void>();
    const { paths, root, close: closeHome } = await createTestHome();
    const runtime = new MiniHarnessRuntime(paths);
    const key = Symbol.for('mini-harness-test-admission');
    const shared = globalThis as typeof globalThis & Record<symbol, (() => Promise<void>) | undefined>;
    shared[key] = () => {
      enter();
      return hold;
    };
    t.after(async () => {
      release();
      delete shared[key];
      await runtime.stop();
      await closeHome();
    });
    const folder = join(paths.plugins, 'staged');
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'plugin.js'),
      "export default () => globalThis[Symbol.for('mini-harness-test-admission')]();",
    );
    await runtime.start();
    const target = await runtime.ctx.harnessSessions.create();
    const obsolete = await runtime.ctx.harnessSessions.create();
    const obsoleteScope = `session:${obsolete.id}` as const;
    const obsoleteConfig = { config: [] };
    await runtime.configuration.update([scopeComposition({ [obsoleteScope]: obsoleteConfig })]);
    const otherDirectory = join(root, 'other');
    mkdirSync(otherDirectory);
    const otherWorkspace = runtime.ctx.harnessWorkspaces.register(otherDirectory);
    const other = await runtime.ctx.harnessSessions.create({ workspaceId: otherWorkspace.id });
    const workspace = `workspace:${target.workspaceId}` as const;
    const updating = runtime.configuration.update([
      scopeComposition({
        [workspace]: {
          config: [{ id: 'staged', name: '../../plugins/staged/plugin.js', disabled: false }],
        },
        [obsoleteScope]: obsoleteConfig,
      }),
    ]);
    let targetRun: Promise<string>;
    let sibling: Promise<string>;
    let deletion: Promise<string[]>;
    try {
      await entered;
      targetRun = sendRun(runtime.ctx, target.id, 'Wait for the new composition');
      assert.equal(runtime.ctx.harnessConversation.info(target.id)?.state, 'queued');
      sibling = sendRun(runtime.ctx, other.id, 'Unaffected workspace');
      deletion = runtime.ctx.harnessSessions.delete([obsolete.id]);
    } finally {
      release();
    }
    await updating;
    assert.deepEqual(await deletion, [obsolete.id]);
    assert.equal(
      scopeDeclarations(readProfile(fixtureProfileFile(paths.home))).find(({ id }) => id === obsoleteScope),
      undefined,
    );
    assert.equal(
      scopeDeclarations(readProfile(fixtureProfileFile(paths.home)))
        .find(({ id }) => id === workspace)
        ?.config?.find(({ id }: { id: string }) => id === 'staged')?.disabled,
      false,
    );
    assert.equal(await sibling, 'Mock response');
    assert.equal(await targetRun, 'Mock response');
  },
);
