import symbols from './symbols/symbol-icon-theme.json' with { type: 'json' };

const names = lowerKeys(symbols.fileNames);
const extensions = lowerKeys(symbols.fileExtensions);
const folders = lowerKeys(symbols.folderNames);
const definitions: Readonly<Record<string, { iconPath: string }>> = symbols.iconDefinitions;

function lowerKeys(values: Readonly<Record<string, string>>) {
  return new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
}

function fileIcon(name: string) {
  const exact = names.get(name);
  if (exact) return exact;
  for (let dot = name.indexOf('.'); dot !== -1; dot = name.indexOf('.', dot + 1)) {
    const icon = extensions.get(name.slice(dot + 1));
    if (icon) return icon;
  }
  return symbols.file;
}

/** Symbols assets and associations are pinned together; paths only select trusted assets. */
export function FileTypeIcon({
  path,
  kind = 'file',
  className,
}: {
  path: string;
  kind?: 'file' | 'directory' | 'directory-open';
  className?: string;
}) {
  const name = path.replaceAll('\\', '/').split('/').filter(Boolean).at(-1)?.toLowerCase() ?? '';
  let icon = fileIcon(name);
  if (kind !== 'file') icon = folders.get(name) ?? symbols.folder;
  const definition = definitions[icon];
  if (!definition) throw new Error('Symbols icon definition is missing: ' + icon);
  let asset = definition.iconPath;
  if (kind === 'directory-open') asset = './icons/folders/folder-open.svg';
  return (
    <img
      className={className ? 'file-type-icon ' + className : 'file-type-icon'}
      src={new URL('./symbols/' + asset, import.meta.url).href}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
