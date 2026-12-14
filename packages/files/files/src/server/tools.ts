import { dirname, resolve } from 'node:path';
import { TextDecoder } from 'node:util';
import { Type } from 'typebox';
import { defineTool, type ToolDefinition, type ToolResult } from '@mini-harness/tools';
import { FileTypeError, type FileReader, type FileView } from '@mini-harness/file-access';
import { DomainError } from '@mini-harness/platform/errors';
import { detectImageMimeType } from '@mini-harness/platform/media';
import { FileSearch, readLimited } from './search.ts';

const grepDefaults = { path: '.', literal: false, ignoreCase: false, limit: 100, context: 0 };
const outputLimit = 48 * 1024;
const pathSchema = Type.String({ minLength: 1, maxLength: 4096 });
const limitSchema = Type.Optional(Type.Integer({ minimum: 1, maximum: 2000 }));
const textResult = (text: string): ToolResult => ({
  state: 'finished',
  content: [
    {
      type: 'text',
      text: text.length > outputLimit ? text.slice(0, outputLimit) + '\n[Output truncated]' : text,
    },
  ],
});
function textFile(bytes: Buffer) {
  if (bytes.includes(0)) throw new Error('Binary files cannot be read or edited as text');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Only UTF-8 text files can be read or edited as text');
  }
}

interface FileToolBinding {
  cwd: string;
  access(): { view: FileView; explicit: FileReader };
  changed(): void;
}

async function readSource(files: FileReader, path: string, signal: AbortSignal) {
  signal.throwIfAborted();
  return readLimited(files, path, undefined, signal).catch((error: unknown) => {
    if (error instanceof FileTypeError && error.kind === 'directory')
      throw new DomainError(
        'invalid_input',
        `Cannot read "${path}": the path is a directory. Use ls to list its contents.`,
        { cause: error },
      );
    throw error;
  });
}

export const fileTools = {
  read: ({ access }: FileToolBinding) =>
    defineTool({
      name: 'read',
      access: 'always',
      label: 'Read',
      description: 'Read a UTF-8 text file. Text offsets are 1-based line numbers.',
      parameters: Type.Object(
        { path: pathSchema, offset: Type.Optional(Type.Integer({ minimum: 1 })), limit: limitSchema },
        { additionalProperties: false },
      ),
      async execute({ path, offset = 1, limit = 2000 }, { signal }) {
        const bytes = await readSource(access().explicit, path, signal);
        signal.throwIfAborted();
        const lines = textFile(bytes).split('\n');
        if (offset > lines.length) throw new Error('Offset exceeds file length (' + lines.length + ' lines)');
        const end = Math.min(lines.length, offset - 1 + limit);
        const result = lines.slice(offset - 1, end).join('\n');
        return textResult(
          result +
            (end < lines.length
              ? `\n[Showing lines ${offset}-${end} of ${lines.length}; use offset ${end + 1} to continue]`
              : ''),
        );
      },
    }),
  read_image: ({ access }: FileToolBinding) =>
    defineTool({
      name: 'read_image',
      access: 'always',
      label: 'Read image',
      description: 'Read a PNG, JPEG, GIF or WebP image file.',
      parameters: Type.Object({ path: pathSchema }, { additionalProperties: false }),
      async execute({ path }, { signal }) {
        const bytes = await readSource(access().explicit, path, signal);
        signal.throwIfAborted();
        const mimeType = detectImageMimeType(bytes);
        if (!mimeType) throw new DomainError('invalid_input', 'Unsupported image format');
        if (bytes.length > 6 * 1024 * 1024) throw new Error('Image exceeds the 6 MiB input limit');
        return {
          state: 'finished',
          content: [{ type: 'image', mimeType, data: bytes.toString('base64') }],
        };
      },
    }),
  write: ({ cwd, access, changed }: FileToolBinding) =>
    defineTool({
      name: 'write',
      access: 'normal',
      label: 'Write',
      description:
        'Create or replace a UTF-8 file by absolute or working-directory-relative path. Creates parent directories.',
      metadata: { guidance: ['Write files by absolute or working-directory-relative path'] },
      parameters: Type.Object(
        { path: pathSchema, content: Type.String({ maxLength: 2 * 1024 * 1024 }) },
        { additionalProperties: false },
      ),
      async execute({ path, content }, { signal, assertAllowed }) {
        const files = access().view;
        assertAllowed();
        try {
          await files.mkdir(dirname(resolve(cwd, path)));
          assertAllowed();
          await files.writeFile(path, content, true, signal);
        } finally {
          changed();
        }
        return textResult(`Wrote ${Buffer.byteLength(content)} bytes to ${path}`);
      },
    }),
  edit: ({ access, changed }: FileToolBinding) =>
    defineTool({
      name: 'edit',
      access: 'normal',
      label: 'Edit',
      description:
        'Apply exact text replacements to a UTF-8 file by absolute or working-directory-relative path. Each oldText must occur exactly once. All edits are validated before writing.',
      metadata: { guidance: ['Edit files with exact text replacements'] },
      parameters: Type.Object(
        {
          path: pathSchema,
          edits: Type.Array(
            Type.Object(
              {
                oldText: Type.String({ minLength: 1 }),
                newText: Type.String(),
              },
              { additionalProperties: false },
            ),
            { minItems: 1, maxItems: 100 },
          ),
        },
        { additionalProperties: false },
      ),
      async execute({ path, edits }, { signal, assertAllowed }) {
        const files = access().view;
        signal.throwIfAborted();
        let text = textFile(await readLimited(files, path, undefined, signal));
        for (const { oldText, newText } of edits) {
          const index = text.indexOf(oldText);
          if (index === -1) throw new Error('Text to replace was not found in ' + path);
          if (text.indexOf(oldText, index + 1) !== -1)
            throw new Error('Text to replace is ambiguous in ' + path + '; include more context');
          text = text.slice(0, index) + newText + text.slice(index + oldText.length);
        }
        assertAllowed();
        await files.writeFile(path, text, false, signal);
        changed();
        return textResult(`Applied ${edits.length} edit${edits.length === 1 ? '' : 's'} to ${path}`);
      },
    }),
  ls: ({ access }: FileToolBinding) =>
    defineTool({
      name: 'ls',
      access: 'always',
      label: 'List',
      description: 'List directory entries by absolute or working-directory-relative path.',
      parameters: Type.Object(
        { path: Type.Optional(pathSchema), limit: limitSchema },
        { additionalProperties: false },
      ),
      async execute({ path = '.', limit = 2000 }, { signal }) {
        const files = access().explicit;
        signal.throwIfAborted();
        const entries = await files.entries(path, signal);
        signal.throwIfAborted();
        return textResult(
          entries
            .slice(0, limit)
            .map(({ name, directory }) => name + (directory ? '/' : ''))
            .join('\n') || '(empty directory)',
        );
      },
    }),
  find: ({ cwd, access }: FileToolBinding) =>
    defineTool({
      name: 'find',
      access: 'always',
      label: 'Find',
      description:
        'Find paths matching a glob below an absolute or working-directory-relative path. Directories end with /. Respects .gitignore and skips links.',
      metadata: { guidance: ['Find files by glob'] },
      parameters: Type.Object(
        {
          pattern: Type.String({ minLength: 1, maxLength: 4096 }),
          path: Type.Optional(pathSchema),
          limit: limitSchema,
        },
        { additionalProperties: false },
      ),
      async execute({ pattern, path = '.', limit = 1000 }, { signal }) {
        const files = access().view;
        signal.throwIfAborted();
        const matches = await new FileSearch(cwd, files).find(pattern, path, limit, signal);
        signal.throwIfAborted();
        return textResult(matches.join('\n') || 'No matches found');
      },
    }),
  grep: ({ cwd, access }: FileToolBinding) =>
    defineTool({
      name: 'grep',
      access: 'always',
      label: 'Search',
      description:
        'Structured text search, not a shell command. Match individual lines using RE2 (no lookaround or backreferences), or literal text. Directory traversal respects .gitignore and skips links; an explicit file is searched directly. Files containing NUL bytes are skipped. Returns path, 1-based line number and text; matching lines use a colon and surrounding context uses a hyphen.',
      metadata: { guidance: ['Search text files below the working directory'] },
      parameters: Type.Object(
        {
          pattern: Type.String({
            minLength: 1,
            maxLength: 4096,
            description: 'Nonempty RE2 expression or literal text, matched against each line separately.',
          }),
          path: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 4096,
              default: grepDefaults.path,
              description:
                'Absolute or working-directory-relative file or directory path, not a glob. Defaults to the working directory.',
            }),
          ),
          glob: Type.Optional(
            Type.String({
              maxLength: 512,
              description:
                'Optional filename glob, or search-root-relative glob when it contains a slash. Filters files, not line contents.',
            }),
          ),
          literal: Type.Optional(
            Type.Boolean({
              default: grepDefaults.literal,
              description: 'Treat pattern as plain text rather than a regular expression.',
            }),
          ),
          ignoreCase: Type.Optional(
            Type.Boolean({
              default: grepDefaults.ignoreCase,
              description: 'Match without regard to case; otherwise matching is case-sensitive.',
            }),
          ),
          limit: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 1000,
              default: grepDefaults.limit,
              description:
                'Maximum number of matching lines across all files, excluding surrounding context.',
            }),
          ),
          context: Type.Optional(
            Type.Integer({
              minimum: 0,
              maximum: 20,
              default: grepDefaults.context,
              description: 'Number of surrounding lines before and after each match.',
            }),
          ),
        },
        { additionalProperties: false },
      ),
      async execute(
        {
          path = grepDefaults.path,
          literal = grepDefaults.literal,
          ignoreCase = grepDefaults.ignoreCase,
          limit = grepDefaults.limit,
          context = grepDefaults.context,
          ...input
        },
        { signal },
      ) {
        const files = access().view;
        signal.throwIfAborted();
        const { matches, limitReached } = await new FileSearch(cwd, files).grep(
          { ...input, path, literal, ignoreCase, limit, context },
          signal,
        );
        return textResult(
          (matches.join('\n') || 'No matches found') + (limitReached ? '\n[Match limit reached]' : ''),
        );
      },
    }),
} satisfies Record<string, (binding: FileToolBinding) => ToolDefinition>;
