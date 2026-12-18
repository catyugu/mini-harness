import type { PreviewResource } from '@mini-harness/file-preview/client';
import css from '../style.module.css';
import { fileTypeIcon } from '@mini-harness/ui-primitives';

// Unbound messages have no workspace authority: never turn them into an unscoped file request.
export function workspaceReference(
  workspaceId: string | null | undefined,
  sessionId: string | undefined,
  path: string,
): PreviewResource | undefined {
  return workspaceId ? { kind: 'workspace', workspaceId, sessionId, path } : undefined;
}

// A normalized reference is a standalone @ followed by a JSON string.
export function references(text: string) {
  const result: { start: number; end: number; path: string }[] = [];
  for (const match of text.matchAll(/(?<!\S)@("(?:\\[^\r\n]|[^"\\\r\n])*")/g)) {
    try {
      const path: string = JSON.parse(match[0].slice(1));
      if (path && !path.includes('\0'))
        result.push({ start: match.index, end: match.index + match[0].length, path });
    } catch {
      // Keep unfinished or malformed input as literal text.
    }
  }
  return result;
}

export function referenceButton(path: string, open: (path: string) => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = css['file-reference']!;
  const icon = fileTypeIcon(path);
  icon.classList.add(css['file-reference-icon']!);
  button.append(icon, path);
  button.title = path;
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => open(path));
  return button;
}
