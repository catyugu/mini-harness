import css from './file-type-icon.module.css';

const extensions = {
  text: 'txt text rst log',
  markdown: 'md markdown mdx',
  pdf: 'pdf',
  image: 'png jpg jpeg gif webp avif bmp ico tiff tif',
  svg: 'svg',
  zip: 'zip tar gz bz2 xz 7z rar',
  typescript: 'ts mts cts',
  'typescript-react': 'tsx',
  javascript: 'js mjs cjs',
  'javascript-react': 'jsx',
  python: 'py pyw',
  c: 'c h',
  cpp: 'cpp cc cxx hpp hh hxx',
  csharp: 'cs',
  rust: 'rs',
  go: 'go',
  java: 'java class',
  json: 'json jsonc',
  yaml: 'yaml yml',
  toml: 'toml',
  xml: 'xml xsd',
  html: 'html htm',
  css: 'css scss sass less',
  bash: 'sh bash zsh fish',
  powershell: 'ps1 psm1',
  'ms-word': 'doc docx',
  'ms-excel': 'xls xlsx',
  'ms-powerpoint': 'ppt pptx',
  binary: 'exe dll so dylib bin',
  audio: 'mp3 wav ogg flac m4a',
  video: 'mp4 mov mkv webm',
  csv: 'csv tsv',
  git: 'gitignore gitattributes gitmodules',
  docker: 'dockerfile',
  cmake: 'cmake',
  makefile: 'mk',
  lock: 'lock',
  font: 'ttf otf woff woff2',
  database: 'sql db sqlite sqlite3',
} as const;

type FileType = keyof typeof extensions | 'file' | 'folder' | 'folder-open';
type EntryKind = 'file' | 'folder' | 'folder-open';

const byExtension = new Map(
  Object.entries(extensions).flatMap(([type, values]) =>
    values.split(' ').map((extension) => [extension, type] as const),
  ),
);
const byName: Readonly<Record<string, FileType>> = {
  dockerfile: 'docker',
  makefile: 'makefile',
  'cmakelists.txt': 'cmake',
  readme: 'markdown',
  license: 'text',
  'pnpm-lock.yaml': 'lock',
  'package-lock.json': 'lock',
  'yarn.lock': 'lock',
};

function classifyFileType(path: string, kind: EntryKind = 'file'): string {
  if (kind !== 'file') return kind;
  if (/[\\/]$/.test(path)) return 'folder';
  const name = path.split(/[\\/]/).at(-1)!.toLowerCase();
  const extension = name.includes('.') ? name.split('.').at(-1)! : '';
  return (Object.hasOwn(byName, name) ? byName[name] : undefined) ?? byExtension.get(extension) ?? 'file';
}

const iconDirectory = new URL('./file-icons/', import.meta.url);

function fileTypeIconUrl(path: string, kind: EntryKind) {
  return new URL(classifyFileType(path, kind) + '.svg', iconDirectory).href;
}

export function FileTypeIcon({
  path,
  kind = 'file',
  size = 16,
  className,
}: {
  path: string;
  kind?: EntryKind;
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={fileTypeIconUrl(path, kind)}
      className={className ? `${css.icon} ${className}` : css.icon}
      data-file-type-icon=""
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
    />
  );
}

/** Native counterpart for CodeMirror editor widgets. */
export function fileTypeIcon(path: string, kind: EntryKind = 'file', size = 16) {
  const image = document.createElement('img');
  image.src = fileTypeIconUrl(path, kind);
  image.className = css.icon!;
  image.dataset.fileTypeIcon = '';
  image.width = size;
  image.height = size;
  image.alt = '';
  image.setAttribute('aria-hidden', 'true');
  return image;
}
