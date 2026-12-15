import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCK_MS, LoginAttemptsService, MAX_FAILED_ATTEMPTS } from './login-attempts.service.js';

describe('LoginAttemptsService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('bloquea tras los fallos seguidos y desbloquea al pasar el tiempo', () => {
    const attempts = new LoginAttemptsService();
    for (let index = 1; index < MAX_FAILED_ATTEMPTS; index++) {
      expect(attempts.fail('pin:a')).toBe(false);
    }
    expect(attempts.fail('pin:a')).toBe(true);
    expect(() => {
      attempts.assertAllowed('pin:a');
    }).toThrow(/intentos fallidos/);
    // Otra cuenta no se ve afectada.
    expect(() => {
      attempts.assertAllowed('pin:b');
    }).not.toThrow();
    vi.advanceTimersByTime(LOCK_MS);
    expect(() => {
      attempts.assertAllowed('pin:a');
    }).not.toThrow();
  });

  it('un acierto reinicia el conteo de fallos', () => {
    const attempts = new LoginAttemptsService();
    for (let index = 1; index < MAX_FAILED_ATTEMPTS; index++) attempts.fail('pin:a');
    attempts.succeed('pin:a');
    for (let index = 1; index < MAX_FAILED_ATTEMPTS; index++) {
      expect(attempts.fail('pin:a')).toBe(false);
    }
  });
});
