const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/** The media type and a readable name for a stored file, from its address. */
export function voiceFileType(url: string): { mediaType: string; name: string } | null {
  const name = decodeURIComponent(url.split('?')[0].split('/').pop() ?? '');
  const mediaType = TYPES[name.split('.').pop()?.toLowerCase() ?? ''];
  return mediaType ? { mediaType, name: name.slice(-100) } : null;
}
