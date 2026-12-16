import { describe, expect, it } from 'vitest';
import {
  backupFileName,
  backupsToPrune,
  parseBackupFileName,
  pgEnvironment,
  RETENTION,
  type RetainedBackup,
} from './backup-files.js';

describe('nombres de respaldo', () => {
  it('ida y vuelta: el nombre conserva motivo y fecha', () => {
    const date = new Date('2026-09-26T03:15:00Z');
    const name = backupFileName('CASH_CLOSE', date);
    expect(name).toBe('karbon-20260926-031500-cierre-caja.dump');
    expect(parseBackupFileName(name)).toEqual({ reason: 'CASH_CLOSE', createdAt: date });
  });

  it('rechaza nombres ajenos o con rutas', () => {
    expect(parseBackupFileName('../../etc/passwd')).toBeNull();
    expect(parseBackupFileName('karbon-20260926-031500-otro.dump')).toBeNull();
    expect(parseBackupFileName('karbon-20260926-031500-manual.dump.exe')).toBeNull();
  });
});

describe('pgEnvironment', () => {
  it('separa credenciales y descarta parámetros de Prisma', () => {
    expect(
      pgEnvironment('postgresql://karbon:p%40ss@localhost:55432/karbon?schema=public'),
    ).toEqual({
      PGHOST: 'localhost',
      PGPORT: '55432',
      PGUSER: 'karbon',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'karbon',
    });
  });
});

describe('backupsToPrune', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const start = Date.UTC(2026, 0, 1, 3, 0, 0);
  const series = (reason: RetainedBackup['reason'], count: number, everyMs = DAY) =>
    Array.from({ length: count }, (_, index) => {
      const createdAt = new Date(start + index * everyMs);
      return { fileName: backupFileName(reason, createdAt), reason, createdAt };
    });

  it('un día con muchos cierres de caja no borra los respaldos nocturnos', () => {
    const scheduled = series('SCHEDULED', 10);
    const closes = series('CASH_CLOSE', 60, 60 * 1000);
    const pruned = backupsToPrune([...closes, ...scheduled]);
    expect(pruned.filter((name) => name.endsWith('programado.dump'))).toEqual([]);
    expect(pruned).toHaveLength(60 - RETENTION.CASH_CLOSE);
    // Se borran los cierres más viejos.
    expect(pruned).toContain(closes[0]?.fileName);
    expect(pruned).not.toContain(closes[59]?.fileName);
  });

  it('guarda los últimos nocturnos y el primero de cada mes', () => {
    const scheduled = series('SCHEDULED', 120); // 1 de enero a 30 de abril
    const kept = new Set(scheduled.map((b) => b.fileName));
    for (const name of backupsToPrune(scheduled)) kept.delete(name);
    const keptDates = scheduled
      .filter((b) => kept.has(b.fileName))
      .map((b) => b.createdAt.toISOString().slice(0, 10));
    expect(keptDates).toEqual(
      expect.arrayContaining(['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01']),
    );
    expect(keptDates).toHaveLength(RETENTION.SCHEDULED + 4);
  });

  it('el mensual solo cubre los últimos 12 meses', () => {
    const scheduled = series('SCHEDULED', 15, 31 * DAY);
    const pruned = backupsToPrune(scheduled);
    // 15 meses distintos: con 14 recientes + 12 mensuales solo sobra el más viejo.
    expect(pruned).toEqual([scheduled[0]?.fileName]);
  });

  it('cada motivo tiene su propio tope', () => {
    const pruned = backupsToPrune([
      ...series('MANUAL', RETENTION.MANUAL + 2),
      ...series('PRE_RESTORE', RETENTION.PRE_RESTORE + 1),
    ]);
    expect(pruned).toHaveLength(3);
  });
});
