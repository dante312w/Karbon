import { describe, expect, it } from 'vitest';
import { licenseClock } from './license.service.js';

const HOUR = 60 * 60 * 1000;
const base = new Date('2027-03-01T12:00:00Z');

describe('licenseClock', () => {
  it('sin marca previa usa el reloj del equipo', () => {
    expect(licenseClock(base, null)).toEqual({ effective: base, clockBehind: false });
  });

  it('si el reloj avanza, usa el reloj', () => {
    const later = new Date(base.getTime() + 5 * HOUR);
    expect(licenseClock(later, base).effective).toBe(later);
  });

  it('si el reloj se atrasa, usa la última hora vista y avisa pasado un día', () => {
    const rolledBack = new Date(base.getTime() - 40 * 24 * HOUR);
    expect(licenseClock(rolledBack, base)).toEqual({ effective: base, clockBehind: true });
  });

  it('un atraso de pocas horas (cambio de hora, NTP) no avisa pero tampoco suma tiempo', () => {
    const slightly = new Date(base.getTime() - 3 * HOUR);
    expect(licenseClock(slightly, base)).toEqual({ effective: base, clockBehind: false });
  });
});
