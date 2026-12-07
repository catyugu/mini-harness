export const imageMimeType = /^image\/(?:png|jpeg|gif|webp)$/;
export const attachmentLimits = { count: 8, fileBytes: 6 * 1024 * 1024, totalBytes: 12 * 1024 * 1024 };

export function decodedSize(data: string) {
  return (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}
