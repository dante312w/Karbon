import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ensureDatabase, migrate } from '../src/database/migrator.js';
import { recreateDatabase, runInBackend, testDatabaseUrl } from './integration/database.js';

const MIGRATIONS_DIR = fileURLToPath(new URL('../prisma/migrations', import.meta.url));
const DATABASE_URL = testDatabaseUrl('karbon_migrator_test');

describe('migrador del servidor embebido', () => {
  it('crea la base, aplica todas las migraciones y es idempotente', async () => {
    await recreateDatabase(DATABASE_URL);
    await ensureDatabase(DATABASE_URL);
    const first = await migrate(DATABASE_URL, MIGRATIONS_DIR);
    expect(first.applied.length).toBeGreaterThan(0);
    expect(first.alreadyApplied).toBe(0);

    const second = await migrate(DATABASE_URL, MIGRATIONS_DIR);
    expect(second.applied).toEqual([]);
    expect(second.alreadyApplied).toBe(first.applied.length);
  });

  it('avisa antes de aplicar una actualización, nunca en una instalación nueva', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'karbon-migraciones-'));
    try {
      const all = (await readdir(MIGRATIONS_DIR, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const last = all.at(-1) ?? '';
      // Instalación de la versión anterior: todas menos la última.
      for (const name of all.slice(0, -1))
        await cp(join(MIGRATIONS_DIR, name), join(dir, name), { recursive: true });
      const url = testDatabaseUrl('karbon_migrator_update_test');
      await recreateDatabase(url);
      await ensureDatabase(url);
      const calls: string[][] = [];
      const beforeApply = (pending: string[]) => {
        calls.push(pending);
        return Promise.resolve();
      };
      await migrate(url, dir, { beforeApply });
      expect(calls).toEqual([]);

      await cp(join(MIGRATIONS_DIR, last), join(dir, last), { recursive: true });
      const update = await migrate(url, dir, { beforeApply });
      expect(calls).toEqual([[last]]);
      expect(update.applied).toEqual([last]);

      await migrate(url, dir, { beforeApply });
      expect(calls).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('es compatible con Prisma: `prisma migrate deploy` no encuentra nada pendiente', () => {
    // Si el formato de _prisma_migrations difiriera, Prisma intentaría reaplicar y fallaría.
    expect(() => {
      runInBackend('npx prisma migrate deploy', DATABASE_URL);
    }).not.toThrow();
  });
});
