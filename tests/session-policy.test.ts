import { describe, expect, it } from 'vitest';
import {
  evaluateSession,
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
  SESSION_REFRESH_INTERVAL_MS,
  shouldRefreshSession,
  stampNewSession,
} from '@/server/session-policy';

describe('session policy', () => {
  const start = 1_700_000_000_000;

  it('accepts a fresh session and skips refresh within the throttle window', () => {
    const session = stampNewSession(3, start);
    const result = evaluateSession(session, 3, start + SESSION_REFRESH_INTERVAL_MS - 1);
    expect(result).toEqual({
      valid: true,
      createdAt: start,
      lastActive: start,
      shouldRefresh: false,
      remainingSeconds: Math.ceil((SESSION_ABSOLUTE_TTL_MS - (SESSION_REFRESH_INTERVAL_MS - 1)) / 1000),
    });
  });

  it('requests a refresh once the throttle interval has elapsed', () => {
    const session = stampNewSession(3, start);
    const now = start + SESSION_REFRESH_INTERVAL_MS;
    const result = evaluateSession(session, 3, now);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.shouldRefresh).toBe(true);
      expect(result.remainingSeconds).toBe(Math.ceil((SESSION_ABSOLUTE_TTL_MS - SESSION_REFRESH_INTERVAL_MS) / 1000));
    }
  });

  it('rejects sessions that have been idle for 30 minutes or more', () => {
    const session = stampNewSession(3, start);
    expect(evaluateSession(session, 3, start + SESSION_IDLE_TTL_MS - 1).valid).toBe(true);
    expect(evaluateSession(session, 3, start + SESSION_IDLE_TTL_MS)).toEqual({ valid: false, reason: 'idle' });
  });

  it('rejects sessions past the 14-day absolute limit even when recently active', () => {
    const session = {
      authed: true,
      epoch: 3,
      createdAt: start,
      lastActive: start + SESSION_ABSOLUTE_TTL_MS - 1000,
    };
    expect(evaluateSession(session, 3, start + SESSION_ABSOLUTE_TTL_MS)).toEqual({
      valid: false,
      reason: 'absolute',
    });
  });

  it('rejects sessions with mismatched epoch or missing timestamps', () => {
    const session = stampNewSession(2, start);
    expect(evaluateSession(session, 3, start + 1000)).toEqual({ valid: false, reason: 'epoch' });
    expect(evaluateSession({ authed: true, epoch: 3 }, 3, start + 1000)).toEqual({ valid: false, reason: 'invalid' });
    expect(evaluateSession({ authed: false, epoch: 3, createdAt: start, lastActive: start }, 3, start)).toEqual({
      valid: false,
      reason: 'invalid',
    });
  });

  it('does not refresh idle timer on background heartbeats, status polls, or static studio assets', () => {
    expect(shouldRefreshSession('/api/gf-studio/presence', 'POST')).toBe(false);
    expect(shouldRefreshSession('/api/gf-studio/logout', 'POST')).toBe(false);
    expect(shouldRefreshSession('/api/gf-studio/site/narration/jobs', 'GET')).toBe(false);
    expect(shouldRefreshSession('/studio/outbox.js', 'GET')).toBe(false);
    expect(shouldRefreshSession('/studio/index.html', 'GET')).toBe(false);

    expect(shouldRefreshSession('/studio', 'GET')).toBe(true);
    expect(shouldRefreshSession('/studio/', 'GET')).toBe(true);
    expect(shouldRefreshSession('/preview/my-post', 'GET')).toBe(true);
    expect(shouldRefreshSession('/api/gf-studio/library/rpc', 'POST')).toBe(true);
    expect(shouldRefreshSession('/api/gf-studio/site/narration/jobs', 'POST')).toBe(true);
  });
});
