export function safeBaseName(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() ?? '';
  const withoutExtension = base.replace(/\.[^.]+$/, '');
  const safe = withoutExtension
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80);
  return safe.length > 0 ? safe : 'converted';
}

function printable(value: string): string {
  let result = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 32 && code !== 127) result += character;
  }
  return result;
}

export function safeDisplayName(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() ?? '';
  const safe = printable(base.normalize('NFKD'))
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  return safe.length > 0 ? safe : 'image';
}

export function uniqueDownloadName(
  originalName: string,
  extension: string,
  used: Set<string>,
): string {
  const base = safeBaseName(originalName);
  const root = `${base}.${extension.toLowerCase()}`;
  let candidate = root;
  let index = 2;

  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${index}.${extension.toLowerCase()}`;
    index += 1;
  }

  used.add(candidate.toLowerCase());
  return candidate;
}
