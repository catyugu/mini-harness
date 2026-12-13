// Adapted from DSH vendor/include/src/patch.ts (da0d9842537f4ce472691d53ad9467eaa5a0b0a8).
import type { NodePath } from '@mini-harness/platform/yaml';
import type { ProfileEntry } from './configuration.ts';

export type PatchOptions = Partial<ProfileEntry> & { insert?: ProfileEntry[] };

export interface EntryOwner {
  index: number;
  /** Declaration address relative to its patch row. An override owns a field at the row itself. */
  path: NodePath;
}

interface IndexedEntry {
  row: ProfileEntry;
  declaration: EntryOwner;
  overrides: Map<string, number>;
}

export class PatchIndex {
  constructor(private readonly entries: ReadonlyMap<string, IndexedEntry>) {}

  get(id: string) {
    return this.entries.get(id)?.row;
  }

  entry(id: string) {
    return this.entries.get(id)!.declaration;
  }

  key(id: string, key: string): EntryOwner {
    const entry = this.entries.get(id)!;
    const index = entry.overrides.get(key);
    return index === undefined ? entry.declaration : { index, path: [] };
  }
}

/** Compose ordered patches and index their actual declaration paths in the same pass. */
export function applyPatches(
  patches: readonly PatchOptions[],
  warn: (format: string, ...args: any[]) => void,
  prepare: (entries: ProfileEntry[], index: number, key: 'insert' | 'config') => ProfileEntry[],
) {
  const data: ProfileEntry[] = [];
  const entries = new Map<string, IndexedEntry>();

  function mount(list: ProfileEntry[], index: number, path: NodePath) {
    for (const [position, row] of list.entries()) {
      const address = [...path, position];
      entries.set(row.id, { row, declaration: { index, path: address }, overrides: new Map() });
      if (row.group && Array.isArray(row.config)) mount(row.config, index, [...address, 'config']);
    }
  }

  function unmount(list: ProfileEntry[]) {
    for (const row of list) {
      entries.delete(row.id);
      if (row.group && Array.isArray(row.config)) unmount(row.config);
    }
  }

  patches.forEach((patch, index) => {
    const { id, insert, name, ...overrides } = patch;
    const target = id ? entries.get(id) : undefined;

    if (insert) {
      if (id && !target) return warn('patch insert: entry %C not found', id);
      if (target && !target.row.group) return warn('patch insert: entry %C is not a group', id);
      const rows = structuredClone(prepare(insert, index, 'insert'));
      if (target && !Array.isArray(target.row.config)) target.row.config = [];
      const list = target ? target.row.config : data;
      list.push(...rows);
      mount(rows, index, ['insert']);
      return;
    }

    if (!id) return warn('patch: id is required for non-insert patches');
    if (!target) return warn('patch: entry %C not found', id);
    const { row } = target;
    if (name && name !== row.name)
      return warn('patch: name mismatch for %C (expected %C, got %C), skipping', id, row.name, name);

    if ('config' in overrides && row.group && Array.isArray(row.config)) unmount(row.config);
    for (const [key, value] of Object.entries(overrides)) {
      Reflect.set(row, key, value);
      target.overrides.set(key, index);
    }
    if ('config' in overrides && row.group && Array.isArray(row.config)) {
      row.config = structuredClone(prepare(row.config, index, 'config'));
      mount(row.config, index, ['config']);
    }
  });

  return { data, index: new PatchIndex(entries) };
}
