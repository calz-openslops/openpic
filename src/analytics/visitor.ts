import { createHash } from 'node:crypto';

export interface UserAgentInfo {
  readonly browser: string;
  readonly os: string;
  readonly device: string;
  readonly bot: boolean;
}

const BOT_PATTERN =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|headless|curl|wget|python-requests|python-urllib|go-http-client|java\/|monitor|uptime|pingdom|datadog|ahrefs|semrush|mj12|screaming|gptbot|claudebot|ccbot|bytespider|applebot|duckduckbot|baiduspider|yandex/i;

export function parseUserAgent(value: string | undefined): UserAgentInfo {
  const ua = value?.trim() ?? '';
  if (ua.length === 0 || BOT_PATTERN.test(ua)) {
    return { browser: 'Bot', os: 'Bot', device: 'Bot', bot: true };
  }

  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Other';

  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Other';

  const device = /iPad|Tablet/.test(ua)
    ? 'Tablet'
    : /Mobi|iPhone|iPod|Android/.test(ua)
      ? 'Mobile'
      : 'Desktop';

  return { browser, os, device, bot: false };
}

export function dayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Daily-rotating visitor identity. The raw IP and user agent never leave this
 * function and are never written to the database.
 */
export function hashVisitor(ip: string, userAgent: string, salt: string, now = new Date()): string {
  return createHash('sha256')
    .update(`${salt}:${dayKey(now)}:${ip}:${userAgent}`)
    .digest('hex')
    .slice(0, 32);
}

export function normalizePath(value: string): string {
  const path = value.split('?')[0]?.split('#')[0] ?? '/';
  return path.replace(/^\/b\/[a-f0-9]{32}\/?$/, '/b/:id') || '/';
}

export function normalizeReferrer(value: string | undefined): string {
  if (!value) return 'Direct';
  try {
    return new URL(value).origin.slice(0, 200);
  } catch {
    return 'Direct';
  }
}
