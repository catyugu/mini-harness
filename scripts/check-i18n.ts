import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const exclude = ['**/node_modules/**', '**/dist/**', '**/tests/**'];
const files = (pattern: string) => globSync(pattern, { exclude }).sort();
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const slots = (value: string) => (value.match(/\{[^{}]+\}/g) ?? []).sort().join(' ');

function compare(path: string, en: unknown, zh: unknown) {
  if (typeof en === 'string' && typeof zh === 'string') {
    if (!en.trim() || !zh.trim() || slots(en) !== slots(zh))
      throw new Error(
        path + ': empty translation or mismatched placeholders: ' + slots(en) + ' / ' + slots(zh),
      );
    return;
  }
  if (!en || !zh || typeof en !== 'object' || typeof zh !== 'object')
    throw new Error(path + ': missing or incompatible en/zh translation');
  for (const key of new Set([...Object.keys(en), ...Object.keys(zh)]))
    compare(path + '.' + key, Reflect.get(en, key), Reflect.get(zh, key));
}

for (const file of files('{packages,examples}/**/package.json')) {
  const directory = dirname(file);
  const entries = json(file).exports ?? {};
  if (
    !existsSync(join(directory, 'locale', 'en.json')) &&
    !existsSync(join(directory, 'locale', 'zh.json')) &&
    !Object.keys(entries).some((key) => key.startsWith('./locale/'))
  )
    continue;
  function metadata(language: string) {
    const key = './locale/' + language + '.json';
    if (entries[key] !== key) throw new Error(file + ': expected export ' + key);
    return json(join(directory, key));
  }
  compare(file, metadata('en'), metadata('zh'));
}

// Dictionary modules contain only string literals and type declarations. Never load a plugin.
for (const file of [
  ...files('packages/**/src/browser/*locale.ts'),
  ...files('examples/*/src/*locale.ts'),
  'packages/client/ui-slots/src/browser/common.ts',
]) {
  const { en, zh } = await import(pathToFileURL(file).href);
  compare(file, en, zh);
}
