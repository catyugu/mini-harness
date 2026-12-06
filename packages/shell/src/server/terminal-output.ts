import { DomainError } from '@mini-harness/platform/errors';

// Strip display controls even when a CSI, OSC or other escape string spans native chunks.
const stringControls = [144, 152, 157, 158, 159];

class TerminalText {
  private mode: 'text' | 'escape' | 'intermediate' | 'csi' | 'string' | 'stringEscape' = 'text';

  private csi: 'start' | 'cursor' | 'other' = 'start';

  constructor(private readonly reportCursor: () => void) {}

  private beginCsi() {
    this.mode = 'csi';
    this.csi = 'start';
  }

  write(chunk: string) {
    let text = '';
    for (const character of chunk) {
      const code = character.charCodeAt(0);
      switch (this.mode) {
        case 'text':
          if (code === 27) this.mode = 'escape';
          else if (code === 155) this.beginCsi();
          else if (stringControls.includes(code)) this.mode = 'string';
          else if (
            character === '\n' ||
            character === '\r' ||
            character === '\t' ||
            (code >= 32 && (code < 127 || code >= 160))
          )
            text += character;
          break;
        case 'escape':
          if (character === '[') this.beginCsi();
          else if (']PX^_'.includes(character)) this.mode = 'string';
          else if (code >= 32 && code <= 47) this.mode = 'intermediate';
          else if (code !== 27) this.mode = 'text';
          break;
        case 'intermediate':
          if (code === 27) this.mode = 'escape';
          else if (code > 47) this.mode = 'text';
          break;
        case 'csi':
          if (code === 27) this.mode = 'escape';
          else if (code >= 64 && code <= 126) {
            this.mode = 'text';
            if (character === 'n' && this.csi === 'cursor') this.reportCursor();
          } else this.csi = this.csi === 'start' && character === '6' ? 'cursor' : 'other';
          break;
        case 'string':
          if (code === 7 || code === 156) this.mode = 'text';
          else if (code === 27) this.mode = 'stringEscape';
          break;
        case 'stringEscape':
          if (character === '\\') this.mode = 'text';
          else if (code !== 27) this.mode = 'string';
          break;
      }
    }
    return text;
  }
}

export class TerminalOutput {
  private readonly bytes: Buffer;
  private readonly text: TerminalText;
  private end = 0;

  constructor(limit: number, reportCursor: () => void) {
    this.bytes = Buffer.alloc(limit);
    this.text = new TerminalText(reportCursor);
  }

  get cursor() {
    return this.end;
  }

  append(chunk: string) {
    const text = this.text.write(chunk);
    if (!text) return false;
    const bytes = Buffer.from(text);
    this.end += bytes.length;
    const data = bytes.subarray(Math.max(0, bytes.length - this.bytes.length));
    const offset = (this.end - data.length) % this.bytes.length;
    const first = data.copy(this.bytes, offset);
    data.copy(this.bytes, 0, first);
    return true;
  }

  assertCursor(cursor: number) {
    if (cursor > this.end) throw new DomainError('invalid_input', 'Cursor is ahead of terminal output');
  }

  read(cursor: number) {
    this.assertCursor(cursor);
    const size = this.bytes.length;
    let start = Math.max(cursor, this.end - size);
    // Both an old cursor and an arbitrary input offset can fall inside a UTF-8 character.
    while (start < this.end && (this.bytes[start % size] & 0xc0) === 0x80) start++;
    const offset = start % size;
    const length = this.end - start;
    const first = this.bytes.subarray(offset, offset + length);
    const bytes =
      length > first.length ? Buffer.concat([first, this.bytes.subarray(0, length - first.length)]) : first;
    return { cursor: this.end, truncated: start !== cursor, output: bytes.toString('utf8') };
  }
}
