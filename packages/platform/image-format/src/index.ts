export const imageMimeType = /^image\/(?:png|jpeg|gif|webp)$/;

export function detectImageMimeType(bytes: Uint8Array) {
  const matches = (offset: number, ...signature: number[]) =>
    signature.every((value, index) => bytes[offset + index] === value);
  if (matches(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (matches(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (matches(0, 71, 73, 70, 56) && (bytes[4] === 55 || bytes[4] === 57) && bytes[5] === 97)
    return 'image/gif';
  if (matches(0, 82, 73, 70, 70) && matches(8, 87, 69, 66, 80)) return 'image/webp';
}
