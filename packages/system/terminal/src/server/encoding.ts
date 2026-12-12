import { isUtf8 } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { TextDecoder } from 'node:util';

const ansiEncodings: Record<string, string> = {
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1252: 'windows-1252',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
};

export function systemAnsiEncoding() {
  const root = process.env.SystemRoot;
  if (process.platform !== 'win32' || !root) return 'utf-8';
  const result = spawnSync(
    join(root, 'System32', 'reg.exe'),
    ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'ACP'],
    { encoding: 'utf8', windowsHide: true, timeout: 2000 },
  );
  const codePage = result.status === 0 && /\bACP\s+REG_SZ\s+(\d+)/.exec(result.stdout)?.[1];
  return (codePage && ansiEncodings[codePage]) || 'utf-8';
}

// ASCII is shared by the supported encodings. Sample only from the first
// non-ASCII byte, through a line ending or 256 bytes (plus up to three bytes
// to finish a UTF-8 character). Choose once, independently of stream chunks.
export async function* decodeOutput(stream: Readable, legacyEncoding: string) {
  if (legacyEncoding === 'utf-8') {
    for await (const chunk of stream.setEncoding('utf8')) yield String(chunk);
    return;
  }

  const sample = Buffer.alloc(259);
  let length = 0;
  let decoder: TextDecoder | undefined;
  const create = (valid: boolean) => new TextDecoder(valid ? 'utf-8' : legacyEncoding, { ignoreBOM: true });
  for await (const chunk of stream) {
    let bytes: Buffer = chunk;
    if (!decoder) {
      if (!length) {
        const first = bytes.findIndex((byte) => byte >= 128);
        if (first === -1) {
          yield bytes.toString('ascii');
          continue;
        }
        if (first) yield bytes.toString('ascii', 0, first);
        bytes = bytes.subarray(first);
      }
      let offset = 0;
      while (offset < bytes.length && !decoder) {
        const byte = bytes[offset++]!;
        sample[length++] = byte;
        const end = byte === 10 || byte === 13 || length === sample.length;
        if (end || length >= 256) {
          const valid = isUtf8(sample.subarray(0, length));
          if (valid || end) decoder = create(valid);
        }
      }
      if (!decoder) continue;
      yield decoder.decode(sample.subarray(0, length), { stream: true });
      bytes = bytes.subarray(offset);
    }
    const text = decoder.decode(bytes, { stream: true });
    if (text) yield text;
  }
  if (decoder) {
    const text = decoder.decode();
    if (text) yield text;
  } else if (length) {
    const prefix = sample.subarray(0, length);
    yield create(isUtf8(prefix)).decode(prefix);
  }
}
