import { existsSync, readFileSync } from 'node:fs';
import { writeAtomic } from '@mini-harness/atomic-file';

export function readJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return structuredClone(fallback);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeJson(file: string, value: unknown) {
  writeAtomic(file, JSON.stringify(value, null, 2) + '\n');
}
