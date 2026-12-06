import { createRequire } from 'node:module';
import type { Terminal } from '@xterm/headless';
import { DomainError } from '@mini-harness/platform/errors';
import type { TerminalSize } from '@mini-harness/process/api';

const require = createRequire(import.meta.url);

export interface TerminalSnapshot {
  /** The parsing revision this snapshot describes. */
  revision: number;
  /** The terminal text, cut to the output budget. */
  output: string;
  truncated: boolean;
}

/**
 * Renders the PTY output stream into the text a terminal displays.
 *
 * The stream rewrites the screen in place, so it is not a log: the screen is the
 * only retained state, one fixed grid, and a read projects it to text.
 */
export class TerminalOutput {
  private readonly terminal: Terminal;
  private revision = 0;

  constructor(
    size: TerminalSize,
    private readonly limit: number,
    respond: (data: string) => void,
  ) {
    const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless');
    // The output budget also decides how many history rows the screen retains.
    const scrollback = Math.max(0, Math.ceil(limit / size.cols) - size.rows);
    this.terminal = new Terminal({
      cols: size.cols,
      rows: size.rows,
      scrollback,
      allowProposedApi: true,
    });
    this.terminal.onData(respond);
  }

  /** Increases after every chunk the headless terminal finished parsing. */
  get cursor() {
    return this.revision;
  }

  /** Resolves after the chunk is parsed, which bounds the unparsed backlog. */
  append(chunk: string) {
    return new Promise<void>((resolve) => {
      this.terminal.write(chunk, () => {
        this.revision++;
        resolve();
      });
    });
  }

  assertCursor(revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision > this.revision)
      throw new DomainError('invalid_input', 'Invalid terminal revision');
  }

  read(revision: number): TerminalSnapshot {
    this.assertCursor(revision);
    const bytes = Buffer.from(this.text(), 'utf8');
    if (bytes.length <= this.limit)
      return { revision: this.revision, output: bytes.toString('utf8'), truncated: false };
    // The tail is the newest text, so keep its last complete characters.
    let start = bytes.length - this.limit;
    while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start++;
    return { revision: this.revision, output: bytes.subarray(start).toString('utf8'), truncated: true };
  }

  dispose() {
    this.terminal.dispose();
  }

  private text() {
    const buffer = this.terminal.buffer.active;
    const lines: string[] = [];
    for (let row = 0; row < buffer.length; row++)
      lines.push((buffer.getLine(row)?.translateToString(true) ?? '').replace(/\s+$/, ''));
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }
}
