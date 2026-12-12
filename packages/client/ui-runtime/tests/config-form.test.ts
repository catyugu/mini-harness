import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
  type ConfigForm,
  type ConfigSnapshotView,
} from '../src/browser/config.ts';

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
  const listeners = new Set<() => void>();
  const writes: Partial<Settings>[] = [];
  const publish = (override: Partial<Settings>) => {
    snapshot = {
      ...snapshot,
      config: { ...inherited, ...override },
      override,
      version: String(Number(snapshot.version) + 1),
    };
    for (const listener of listeners) listener();
    return snapshot;
  };
  const source: ConfigForm<Settings> = {
    id: 'example',
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {},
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
  const model = new SettingsFormModel(
    source,
    [settingsNumberField('limit'), settingsTextField('label')],
    lifetime.signal,
  );
  return { source, model, publish, writes, lifetime };
}

test('settings drafts preserve invalid text and write only staged overrides', async () => {
  const { model, writes, publish, lifetime } = configuration();
  const release = model.subscribe(() => {});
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
  release();
  const last = model.getSnapshot();
  lifetime.abort();
  publish({ limit: 24 });
  assert.equal(model.getSnapshot(), last);
});

test('accepted updates fence a draft without replacing it on save or restore refusal', async () => {
  const { model, publish, lifetime } = configuration();
  const release = model.subscribe(() => {});
  model.actions.edit('limit', '19');
  publish({ limit: 11, label: 'Remote' });
  await model.actions.save();
  assert.equal(model.getSnapshot().fields.limit.text, '19');
  assert.match(String(model.getSnapshot().error), /Configuration changed/);
  await model.actions.restore();
  assert.equal(model.getSnapshot().fields.limit.text, '19');
  assert.match(String(model.getSnapshot().error), /Configuration changed/);
  release();
  const reopen = model.subscribe(() => {});
  assert.equal(model.getSnapshot().fields.limit.text, '11');
  assert.equal(model.getSnapshot().error, undefined);
  model.actions.edit('label', 'New label');
  await model.actions.save();
  assert.equal(model.getSnapshot().fields.label.text, 'New label');
  reopen();
  lifetime.abort();
});

test('a settings draft stays alive until its final reader leaves', () => {
  const { model, lifetime } = configuration();
  let updates = 0;
  const listener = () => {
    updates += 1;
  };
  const first = model.subscribe(listener);
  const second = model.subscribe(listener);
  model.actions.edit('limit', 'not a number');
  assert.equal(updates, 2);
  const staged = model.getSnapshot();
  // The frame and the selector may clean up in either order.
  model.actions.discard();
  first();
  first();
  model.actions.discard();
  assert.equal(model.getSnapshot(), staged);
  model.actions.edit('label', 'Still editing');
  assert.equal(updates, 3);
  assert.equal(model.getSnapshot().fields.limit.text, 'not a number');
  assert.equal(model.getSnapshot().fields.label.text, 'Still editing');
  second();
  assert.equal(updates, 3);
  assert.equal(model.getSnapshot().fields.limit.text, '8');
  assert.equal(model.getSnapshot().fields.label.text, 'Custom');
  assert.equal(model.getSnapshot().dirty, false);
  assert.equal(model.getSnapshot().invalid, false);
  lifetime.abort();
});

test('a closed form cannot overwrite a new draft when its pending write settles', async () => {
  const { source, model, lifetime } = configuration();
  let accept!: () => void;
  const blocked = new Promise<void>((resolve) => {
    accept = resolve;
  });
  const save = source.save;
  source.save = async (value, version) => {
    await blocked;
    return save(value, version);
  };
  const release = model.subscribe(() => {});
  const other = model.subscribe(() => {});
  model.actions.edit('limit', '21');
  const pending = model.actions.save();
  assert.equal(model.getSnapshot().saving, true);
  release();
  model.actions.discard();
  assert.equal(model.getSnapshot().saving, true);
  assert.equal(model.getSnapshot().fields.limit.text, '21');
  other();
  assert.equal(model.getSnapshot().saving, false);
  assert.equal(model.getSnapshot().fields.limit.text, '8');
  const reopened = model.subscribe(() => {});
  model.actions.edit('limit', '22');
  accept();
  await pending;
  assert.equal(source.getSnapshot().config.limit, 21);
  assert.equal(model.getSnapshot().fields.limit.text, '22');
  assert.equal(model.getSnapshot().dirty, true);
  assert.equal(model.getSnapshot().saving, false);
  assert.equal(model.getSnapshot().saved, false);
  reopened();
  lifetime.abort();
});

test('a closed form cannot publish a stale write refusal into a reopened draft', async () => {
  const { source, model, lifetime } = configuration();
  let refuse!: (error: Error) => void;
  source.save = () =>
    new Promise((_, reject) => {
      refuse = reject;
    });
  const release = model.subscribe(() => {});
  model.actions.edit('limit', '21');
  const pending = model.actions.save();
  release();
  const reopened = model.subscribe(() => {});
  model.actions.edit('limit', '22');
  refuse(new Error('Old form write refused'));
  await pending;
  assert.equal(model.getSnapshot().fields.limit.text, '22');
  assert.equal(model.getSnapshot().dirty, true);
  assert.equal(model.getSnapshot().error, undefined);
  assert.equal(model.getSnapshot().saving, false);
  reopened();
  lifetime.abort();
});
