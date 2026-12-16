import { describe, expect, it } from 'vitest';
import { COOL_DOWN_DELAY_MS, planRestart, QUICK_RESTART_DELAY_MS } from './restart-policy';

describe('planRestart', () => {
  it('reinicia rápido tras una caída aislada', () => {
    const plan = planRestart([], 1_000);
    expect(plan).toEqual({ history: [1_000], coolingDown: false, delayMs: QUICK_RESTART_DELAY_MS });
  });

  it('tras 5 caídas en un minuto espera, pero nunca se rinde', () => {
    let history: number[] = [];
    const delays: number[] = [];
    for (let second = 0; second < 6; second += 1) {
      const plan = planRestart(history, second * 3_000);
      history = plan.history;
      delays.push(plan.delayMs);
    }
    expect(delays.slice(0, 5)).toEqual(Array(5).fill(QUICK_RESTART_DELAY_MS));
    expect(delays[5]).toBe(COOL_DOWN_DELAY_MS);
  });

  it('olvida las caídas de hace más de un minuto', () => {
    const old = [0, 1_000, 2_000, 3_000, 4_000];
    const plan = planRestart(old, 70_000);
    expect(plan.history).toEqual([70_000]);
    expect(plan.coolingDown).toBe(false);
  });
});
