import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../core/errors.js';
import { AdminSessions, secureCompare, type AdminSessionPayload } from './session.js';

const COOKIE_NAME = 'openpic_admin';
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const SESSION_HOURS = 12;

interface AttemptState {
  failures: number;
  lockedUntil: number;
}

export class AdminAuth {
  private readonly sessions: AdminSessions;
  private readonly attempts = new Map<string, AttemptState>();

  constructor(
    private readonly user: string,
    private readonly password: string,
    sessionSecret: string,
    private readonly logger?: FastifyBaseLogger,
  ) {
    this.sessions = new AdminSessions(sessionSecret, SESSION_HOURS);
  }

  authenticate(request: FastifyRequest): AdminSessionPayload | undefined {
    return this.sessions.verify(request.cookies?.[COOKIE_NAME]);
  }

  requireAdmin = async (request: FastifyRequest): Promise<void> => {
    if (!this.authenticate(request)) {
      throw new AppError('UNAUTHORIZED', 'Admin login required', 401);
    }
  };

  login(request: FastifyRequest, reply: FastifyReply, username: string, password: string): void {
    const key = request.ip;
    const now = Date.now();
    const state = this.attempts.get(key);

    if (state?.lockedUntil && state.lockedUntil > now) {
      const minutes = Math.max(1, Math.ceil((state.lockedUntil - now) / 60_000));
      throw new AppError(
        'ADMIN_LOCKED',
        `Too many failed login attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        429,
      );
    }

    const userMatches = secureCompare(this.user, username);
    const passwordMatches = secureCompare(this.password, password);
    if (!userMatches || !passwordMatches) {
      this.fail(key, now);
      this.logger?.warn('admin login failed');
      throw new AppError('INVALID_CREDENTIALS', 'Invalid username or password', 401);
    }

    this.attempts.delete(key);
    const token = this.sessions.create(now);
    reply.setCookie(COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: request.protocol === 'https',
      maxAge: SESSION_HOURS * 60 * 60,
    });
  }

  logout(reply: FastifyReply): void {
    reply.clearCookie(COOKIE_NAME, { path: '/' });
  }

  private fail(key: string, now: number): void {
    const state = this.attempts.get(key) ?? { failures: 0, lockedUntil: 0 };
    state.failures += 1;
    if (state.failures >= MAX_FAILURES) {
      state.failures = 0;
      state.lockedUntil = now + LOCK_MS;
    }
    this.attempts.set(key, state);
  }
}
