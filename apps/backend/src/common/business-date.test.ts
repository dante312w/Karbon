import { describe, expect, it } from 'vitest';
import { businessDate } from './business-date.js';

describe('businessDate', () => {
  it('a las 10:00 p. m. en Bogotá sigue siendo el mismo día, aunque en UTC ya sea mañana', () => {
    const at = new Date('2026-12-16T03:00:00Z');
    expect(businessDate('America/Bogota', at)).toBe('2026-12-15');
    expect(businessDate('UTC', at)).toBe('2026-12-16');
  });

  it('respeta zonas adelantadas', () => {
    expect(businessDate('Asia/Tokyo', new Date('2026-12-15T20:00:00Z'))).toBe('2026-12-16');
  });
});
