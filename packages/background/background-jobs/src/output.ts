import { DomainError } from '@mini-harness/operation-error';
import type { OutputChunk, WorkOutput } from '@mini-harness/background/shared';

function boundary(bytes: Buffer, offset: number) {
  while (offset < bytes.length && (bytes.readUInt8(offset) & 0xc0) === 0x80) offset++;
  return offset;
}

/** Absolute UTF-8 byte positions survive eviction and independent consumer reads. */
export class WorkOutputRing {
  private chunks: OutputChunk[] = [];
  cursor = 0;

  constructor(private readonly capacity = 1024 * 1024) {}

  write(text: string, channel: string) {
    const bytes = Buffer.from(text);
    if (!bytes.length) return;
    const start = this.cursor;
    this.cursor += bytes.length;
    this.chunks.push({ start, end: this.cursor, channel, text: bytes.toString('utf8') });
    this.trim();
  }

  private trim() {
    const minimum = this.cursor - this.capacity;
    while (this.chunks[0] && (this.chunks[0].end <= minimum || this.chunks.length > 2048))
      this.chunks.shift();
    const first = this.chunks[0];
    if (first && first.start < minimum) {
      const bytes = Buffer.from(first.text);
      const cut = boundary(bytes, minimum - first.start);
      if (cut === bytes.length) this.chunks.shift();
      else
        this.chunks[0] = { ...first, start: first.start + cut, text: bytes.subarray(cut).toString('utf8') };
    }
  }

  read(after = 0): WorkOutput {
    return readWorkOutput({ cursor: this.cursor, chunks: this.chunks }, after);
  }
}

export function readWorkOutput(
  { cursor, chunks: source }: { cursor: number; chunks: readonly OutputChunk[] },
  after = 0,
): WorkOutput {
  if (!Number.isSafeInteger(after) || after < 0)
    throw new DomainError('invalid_input', 'Invalid output cursor');
  const chunks: OutputChunk[] = [];
  if (after >= cursor) return { cursor, truncated: false, chunks };
  for (const chunk of source) {
    if (chunk.end <= after || !chunk.text) continue;
    if (after <= chunk.start) chunks.push({ ...chunk });
    else {
      const bytes = Buffer.from(chunk.text);
      const cut = boundary(bytes, after - chunk.start);
      if (cut < bytes.length)
        chunks.push({ ...chunk, start: chunk.start + cut, text: bytes.subarray(cut).toString('utf8') });
    }
  }
  return { cursor, truncated: (chunks[0]?.start ?? cursor) > after, chunks };
}
