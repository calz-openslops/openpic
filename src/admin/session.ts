import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface AdminSessionPayload {
  readonly sub: 'admin';
  readonly iat: number;
  readonly exp: number;
}

function encode(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function decode(value: string): string {
  return Buffer.from(value, 'base64url').toString('utf8');
}

export function secureCompare(expected: string, provided: string): boolean {
  const left = createHash('sha256').update(expected).digest();
  const right = createHash('sha256').update(provided).digest();
  return timingSafeEqual(left, right);
}

export class AdminSessions {
  private readonly ttlMs: number;

  constructor(
    private readonly secret: string,
    ttlHours = 12,
  ) {
    this.ttlMs = ttlHours * 60 * 60 * 1000;
  }

  create(now = Date.now()): string {
    const payload: AdminSessionPayload = {
      sub: 'admin',
      iat: now,
      exp: now + this.ttlMs,
    };
    const encoded = encode(JSON.stringify(payload));
    const signature = this.sign(encoded);
    return `${encoded}.${signature}`;
  }

  verify(token: string | undefined, now = Date.now()): AdminSessionPayload | undefined {
    if (!token) return undefined;
    const [encoded, signature, extra] = token.split('.');
    if (!encoded || !signature || extra !== undefined) return undefined;

    const expected = this.sign(encoded);
    if (expected.length !== signature.length) return undefined;
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return undefined;

    try {
      const payload = JSON.parse(decode(encoded)) as Partial<AdminSessionPayload>;
      if (payload.sub !== 'admin') return undefined;
      if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number') return undefined;
      if (payload.exp <= now) return undefined;
      if (payload.iat > now + 60_000) return undefined;
      return payload as AdminSessionPayload;
    } catch {
      return undefined;
    }
  }

  private sign(encoded: string): string {
    return createHmac('sha256', this.secret).update(encoded).digest('base64url');
  }
}
