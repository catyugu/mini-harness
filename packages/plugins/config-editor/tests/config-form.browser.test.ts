/// <reference lib="es2024.promise" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from '@mini-harness/cordis';
import { createNotifier } from '@mini-harness/ui-runtime';
import { Type } from 'typebox';
import { setImmediate } from 'node:timers/promises';
import type { ConfigSnapshot } from '../src/shared.ts';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
  type SettingsFieldSpec,
  type ConfigForm,
  type ConfigSnapshotView,
} from '../src/client.ts';

type Settings = { limit: number; label: string };
function configuration() {
  const lifetime = new AbortController();
  const inherited = { limit: 4, label: 'Inherited' };
  let snapshot: ConfigSnapshotView<Settings> = {
    config: { limit: 8, label: 'Custom' },
    inherited,
    override: { limit: 8, label: 'Custom' },
    version: '1',
    editable: true,
  };
  const events = createNotifier(lifetime.signal);
  const writes: Partial<Settings>[] = [];
  const publish = (override: Partial<Settings>) => {
    snapshot = {
      ...snapshot,
      config: { ...inherited, ...override },
      override,
      version: String(Number(snapshot.version) + 1),
    };
    events.notify();
    return snapshot;
  };
  const source: ConfigForm<Settings> = {
    id: 'example',
    getSnapshot: () => snapshot,
    subscribe: events.subscribe,
    async save(value, version) {
      if (version !== snapshot.version) throw new Error('Configuration changed');
      writes.push(value);
      return publish(value);
    },
    async restore(version) {
      if (version !== snapshot.version) throw new Error('Configuration changed');
      return publish({});
    },
  };
  class PluginField implements SettingsFieldSpec<'limit'> {
    readonly field = 'limit';
    #codec = settingsNumberField(this.field);
    format(value: unknown) {
      return this.#codec.format(value);
    }
    parse(text: string) {
      return this.#codec.parse(text);
    }
  }
  const model = new SettingsFormModel(
    source,
    [new PluginField(), settingsTextField('label')],
    lifetime.signal,
  );
  return { source, model, publish, writes, lifetime };
}

test('settings drafts retain invalid text and rejected edits until the final reader leaves', async () => {
  const { model, writes, publish, lifetime } = configuration();
  let updates = 0;
  const listener = () => updates++;
  const release = model.subscribe(listener);
  const first = model.subscribe(listener);
  model.actions.edit('limit', 'not a number');
  assert.equal(updates, 2);
  const staged = model.getSnapshot();
  first();
  first();
  assert.equal(model.getSnapshot(), staged);
  model.actions.edit('label', 'Still editing');
  assert.equal(updates, 3);
  assert.equal(model.getSnapshot().fields.label.text, 'Still editing');
  release();
  assert.equal(updates, 3);
  assert.equal(model.getSnapshot().fields.limit.text, '8');
  assert.equal(model.getSnapshot().fields.label.text, 'Custom');
  assert.equal(model.getSnapshot().dirty, false);
  assert.equal(model.getSnapshot().invalid, false);
  const reopen = model.subscribe(() => {});
  model.actions.edit('limit', 'not a number');
  assert.equal(model.getSnapshot().fields.limit.text, 'not a number');
  assert.equal(model.getSnapshot().invalid, true);
  await model.actions.save();
  assert.equal(writes.length, 0);
  model.actions.edit('limit', '12');
  await model.actions.save();
  assert.deepEqual(writes, [{ limit: 12, label: 'Custom' }]);
  assert.equal(model.getSnapshot().dirty, false);
  assert.equal(model.getSnapshot().saved, true);
  model.actions.resetField('limit');
  assert.equal(model.getSnapshot().fields.limit.text, '4');
  assert.equal(model.getSnapshot().fields.limit.overridden, false);
  await model.actions.save();
  assert.deepEqual(writes.at(-1), { label: 'Custom' });
  model.actions.edit('limit', '19');
  publish({ limit: 11, label: 'Remote' });
  await model.actions.save();
  assert.equal(model.getSnapshot().fields.limit.text, '19');
  assert.match(String(model.getSnapshot().error), /Configuration changed/);
  await model.actions.restore();
  assert.equal(model.getSnapshot().fields.limit.text, '19');
  assert.match(String(model.getSnapshot().error), /Configuration changed/);
  reopen();
  const refreshed = model.subscribe(() => {});
  assert.equal(model.getSnapshot().fields.limit.text, '11');
  assert.equal(model.getSnapshot().error, undefined);
  model.actions.edit('label', 'New label');
  await model.actions.save();
  assert.equal(model.getSnapshot().fields.label.text, 'New label');
  // Repeat undo with an inherited value and an equal authored override.
  for (const overridden of [false, true]) {
    const original = overridden ? { limit: 4 } : {};
    publish(original);
    const text = overridden ? '4' : '04.0';
    model.actions.edit('limit', '9');
    model.actions.edit('limit', text);
    assert.deepEqual(model.getSnapshot().fields.limit, { text, invalid: false, overridden });
    assert.equal(model.getSnapshot().dirty, false);
    model.actions.edit('label', ' changed ');
    await model.actions.save();
    assert.deepEqual(writes.pop(), { ...original, label: 'changed' });
  }
  model.actions.resetField('limit');
  model.actions.edit('label', '   ');
  assert.equal(model.getSnapshot().fields.label.text, '   ');
  await model.actions.save();
  assert.deepEqual(writes.pop(), {});
  refreshed();
  const last = model.getSnapshot();
  lifetime.abort();
  publish({ limit: 24 });
  assert.equal(model.getSnapshot(), last);
});

test('a closed form cannot publish an accepted or refused stale write into a reopened draft', async () => {
  const { source, model, lifetime } = configuration();
  const save = source.save;
  for (const accepted of [true, false]) {
    const gate = Promise.withResolvers<void>();
    source.save = (value, version) => gate.promise.then(() => save(value, version));
    const before = source.getSnapshot().config.limit;
    const first = model.subscribe(() => {}),
      other = model.subscribe(() => {});
    model.actions.edit('limit', String(before + 1));
    const pending = model.actions.save();
    first();
    assert.partialDeepStrictEqual(model.getSnapshot(), {
      saving: true,
      fields: { limit: { text: String(before + 1) } },
    });
    other();
    assert.partialDeepStrictEqual(model.getSnapshot(), {
      saving: false,
      fields: { limit: { text: String(before) } },
    });
    const reopen = model.subscribe(() => {});
    model.actions.edit('limit', '22');
    if (accepted) gate.resolve();
    else gate.reject(Error('Old form write refused'));
    await pending;
    assert.equal(source.getSnapshot().config.limit, accepted ? before + 1 : before);
    assert.partialDeepStrictEqual(model.getSnapshot(), {
      fields: { limit: { text: '22' } },
      dirty: true,
      saving: false,
      saved: false,
      error: undefined,
    });
    reopen();
  }
  lifetime.abort();
});

test('configuration synchronizes once per remote activation and never spins on mismatched metadata', async (t) => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const { subscribe, notify } = createNotifier(ctx.fiber.signal);
  let current = { target: 'profile' as 'profile' | 'home', config: { limit: 4 }, version: 'profile' };
  ctx.provide('miniConfig', { resolve: () => ({ getSnapshot: () => current, subscribe }) });
  const refresh = t.mock.fn(async () => {});
  ctx.provide('miniBrowserProfile', { refresh, failures: { getSnapshot: () => new Map(), subscribe } });
  const form = clientConfig(ctx, Type.Object({ limit: Type.Number() }), 'fixture', 'home');
  assert.equal(form.getSnapshot().version, null);
  const held = Promise.withResolvers<ConfigSnapshot>();
  const config = current.config,
    value = { config, inherited: config, override: null, version: 'home', editable: true };
  const read = t.mock.fn(async (): Promise<ConfigSnapshot> => value);
  read.mock.mockImplementationOnce(() => held.promise);
  const mount = () => ctx.provide('remote.configuration', { read, write: read, restore: read });
  const counts = () => [read.mock.callCount(), refresh.mock.callCount()];
  const publish = async (next: Partial<typeof current>) => {
    current = { ...current, ...next };
    notify();
    await setImmediate();
  };
  const unmount = mount();
  await setImmediate();
  assert.deepEqual(counts(), [1, 0]);
  await publish({ version: 'profile2' });
  notify();
  assert.deepEqual(counts(), [1, 0]);
  await unmount();
  const remove = mount();
  await setImmediate();
  assert.partialDeepStrictEqual(form.getSnapshot(), { editable: true, version: 'home' });
  assert.equal(refresh.mock.callCount(), 0);
  held.resolve({ ...value, version: 'obsolete', editable: false });
  await setImmediate();
  assert.equal(form.getSnapshot().version, 'home');
  await publish({ target: 'home', version: 'home', config: { limit: 6 } });
  assert.partialDeepStrictEqual(form.getSnapshot(), {
    editable: false,
    config: { limit: 6 },
    reason: { code: 'conflict' },
  });
  assert.deepEqual(counts(), [4, 1]);
  await publish({ config });
  assert.equal(form.getSnapshot().editable, true);
  await publish({ version: 'wrong target version' });
  assert.equal(form.getSnapshot().editable, false);
  assert.deepEqual(counts(), [7, 2]);
  await remove();
  await assert.rejects(form.restore('home'));
});
