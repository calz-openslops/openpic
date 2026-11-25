import { describe, expect, it } from 'vitest';
import { AdminSessions, secureCompare } from '../src/admin/session.js';

describe('admin sessions', () => {
  it('creates and verifies a signed session', () => {
    const sessions = new AdminSessions('x'.repeat(32), 1);
    const now = Date.UTC(2026, 4, 10, 12);
    const token = sessions.create(now);
    expect(sessions.verify(token, now + 1000)).toMatchObject({ sub: 'admin' });
  });

  it('rejects expired, tampered and malformed sessions', () => {
    const sessions = new AdminSessions('x'.repeat(32), 1);
    const now = Date.UTC(2026, 4, 10, 12);
    const token = sessions.create(now);

    expect(sessions.verify(token, now + 2 * 60 * 60 * 1000)).toBeUndefined();
    expect(sessions.verify(`${token}tampered`, now)).toBeUndefined();
    expect(sessions.verify('not-a-token', now)).toBeUndefined();
    expect(sessions.verify(undefined, now)).toBeUndefined();
  });

  it('compares credentials without leaking length information', () => {
    expect(secureCompare('secret', 'secret')).toBe(true);
    expect(secureCompare('secret', 'secre')).toBe(false);
    expect(secureCompare('secret', 'different')).toBe(false);
  });
});
