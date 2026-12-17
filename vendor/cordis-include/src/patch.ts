// Adapted from DSH vendor/include/src/patch.ts (da0d9842537f4ce472691d53ad9467eaa5a0b0a8).
import type { NodePath } from '@mini-harness/platform/yaml';
import type { ProfileEntry, ProfileEntryInput } from './profile.ts';

export interface PatchOptions extends Partial<ProfileEntryInput> {
  insert?: ProfileEntryInput[];
}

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
  prepare: (entries: ProfileEntryInput[], index: number, path: NodePath) => ProfileEntry[],
) {
  const data: ProfileEntry[] = [];
  const entries = new Map<string, IndexedEntry>();
  const owners = new PatchIndex(entries);

  function mount(list: ProfileEntry[], index: number, path: NodePath) {
    for (const [position, row] of list.entries()) {
      const address = [...path, position];
      entries.set(row.id, { row, declaration: { index, path: address }, overrides: new Map() });
      if (row.group && Array.isArray(row.config)) mount(row.config, index, [...address, 'config']);
    }
  }

  // A group can be switched off and back on without replacing its (possibly mixed-origin) children.
  function mounted(list: unknown): list is ProfileEntry[] {
    return (
      Array.isArray(list) && list.length > 0 && list.every((row) => row && entries.get(row.id)?.row === row)
    );
  }

  function unmount(list: ProfileEntry[]): ProfileEntryInput[] {
    return list.map(({ moduleParent: _parent, ...row }) => {
      entries.delete(row.id);
      if (mounted(row.config)) row.config = unmount(row.config);
      return row;
    });
  }

  patches.forEach((patch, index) => {
    const { id, insert, name, ...overrides } = patch;
    const target = id ? entries.get(id) : undefined;

    if (insert) {
      if (id && !target) return warn('patch insert: entry %C not found', id);
      if (target && !target.row.group) return warn('patch insert: entry %C is not a group', id);
      const rows = structuredClone(prepare(insert, index, ['insert']));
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

    if ('config' in overrides && mounted(row.config)) unmount(row.config);
    for (const [key, value] of Object.entries(overrides)) {
      Reflect.set(row, key, value);
      target.overrides.set(key, index);
    }
    if (row.group && Array.isArray(row.config) && !mounted(row.config)) {
      // A later patch can turn an existing config into a child list without replacing it.
      const owner = owners.key(id, 'config');
      const path = [...owner.path, 'config'];
      row.config = structuredClone(prepare(row.config, owner.index, path));
      mount(row.config, owner.index, path);
    }
  });

  for (const { row } of entries.values()) {
    if (!row.group && mounted(row.config)) row.config = unmount(row.config);
  }
  return { data, index: owners };
}
