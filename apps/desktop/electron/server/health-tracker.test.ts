import { describe, expect, it } from 'vitest';
import { type HealthCheck, HealthTracker } from './health-tracker';

function run(checks: HealthCheck[]): string[] {
  const tracker = new HealthTracker();
  return checks.map((check) => tracker.record(check));
}

describe('HealthTracker', () => {
  it('un fallo suelto no hace nada', () => {
    expect(run(['ok', 'no-response', 'ok'])).toEqual(['none', 'none', 'none']);
  });

  it('avisa a los 30 s, interviene al minuto y repite cada minuto', () => {
    const fails: HealthCheck[] = Array<HealthCheck>(8).fill('no-response');
    expect(run(fails)).toEqual([
      'none',
      'degraded',
      'none',
      'recover',
      'none',
      'none',
      'none',
      'recover',
    ]);
  });

  it('informa la recuperación solo si había avisado', () => {
    expect(run(['database-down', 'database-down', 'ok', 'ok'])).toEqual([
      'none',
      'degraded',
      'recovered',
      'none',
    ]);
  });
});
