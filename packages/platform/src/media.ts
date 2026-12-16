export const imageMimeType = /^image\/(?:png|jpeg|gif|webp)$/;

export function detectImageMimeType(prefix: Buffer) {
  if (prefix.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (prefix.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (/^GIF8[79]a/.test(prefix.toString('ascii', 0, 6))) return 'image/gif';
  if (prefix.toString('ascii', 0, 4) === 'RIFF' && prefix.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp';
}
