export const imageMimeType = /^image\/(?:png|jpeg|gif|webp)$/;
export const attachmentLimits = { count: 8, fileBytes: 6 * 1024 * 1024, totalBytes: 12 * 1024 * 1024 };

export function decodedSize(data: string) {
  const padding = data.endsWith('==') ? 2 : Number(data.endsWith('='));
  return (data.length / 4) * 3 - padding;
}
