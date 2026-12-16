import { PrismaPg } from '@prisma/adapter-pg';
import { FiscalDocumentType } from '@karbon/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { businessDate } from '../src/common/business-date.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { createPgAdapter } from '../src/prisma/pg-adapter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ConfigCatalogService } from '../src/modules/settings/catalog-config.service.js';
import { type Harness, startApp } from './integration/harness.js';
import { TEST_DATABASE_URL } from './integration/database.js';

class Rollback extends Error {}

/** Segundos entre lo que la app guardó y la hora real del servidor. */
async function secondsOff(prisma: PrismaClient): Promise<number> {
  const log = await prisma.auditLog.create({
    data: { action: 'test.timezone', entity: 'test', createdAt: new Date() },
  });
  const [row] = await prisma.$queryRaw<{ off: number }[]>`
    SELECT abs(extract(epoch FROM (created_at - now())))::float AS off
    FROM audit_logs WHERE id = ${log.id}::uuid`;
  await prisma.auditLog.delete({ where: { id: log.id } });
  return row?.off ?? Number.NaN;
}

/**
 * La base de pruebas está en hora de Colombia, como el PostgreSQL embebido de un PC de caja
 * (global-setup). Las fechas que guarda la app deben ser exactas igual (ADR 0020).
 */
describe('zona horaria del servidor de base de datos (integración)', () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await startApp();
  });

  afterAll(async () => {
    await harness.close();
  });

  it('la base de pruebas está, a propósito, en America/Bogota', async () => {
    const plain = new PrismaClient({
      adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }),
    });
    const [row] = await plain.$queryRaw<{ TimeZone: string }[]>`SHOW timezone`;
    await plain.$disconnect();
    expect(row?.TimeZone).toBe('America/Bogota');
  });

  it('sin forzar UTC, las fechas guardadas quedarían 5 horas corridas', async () => {
    const plain = new PrismaClient({
      adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }),
    });
    const off = await secondsOff(plain);
    await plain.$disconnect();
    expect(off).toBeGreaterThan(4 * 3600);
  });

  it('con la conexión de la app las fechas son exactas', async () => {
    const utc = new PrismaClient({ adapter: createPgAdapter(TEST_DATABASE_URL) });
    expect(await secondsOff(utc)).toBeLessThan(60);
    await utc.$disconnect();
    expect(await secondsOff(harness.app.get(PrismaService))).toBeLessThan(60);
  });

  it('la vigencia de un rango se compara con la fecha del negocio, no con la de UTC', async () => {
    const prisma = harness.app.get(PrismaService);
    const catalog = harness.app.get(ConfigCatalogService);
    // A cualquier hora, al menos una de estas zonas está en un día distinto al de UTC.
    for (const zone of ['Etc/GMT-14', 'Etc/GMT+12']) {
      const today = businessDate(zone);
      let taken: { prefix: string; number: number } | null = null;
      // El rango de prueba se crea y se descarta en la misma transacción.
      await prisma
        .$transaction(async (tx) => {
          await tx.numberingRange.updateMany({
            where: { documentType: FiscalDocumentType.CREDIT_NOTE },
            data: { isActive: false },
          });
          await tx.numberingRange.create({
            data: {
              documentType: FiscalDocumentType.CREDIT_NOTE,
              prefix: 'NCZ',
              rangeFrom: 1,
              rangeTo: 10,
              nextNumber: 1,
              validFrom: new Date(`${today}T00:00:00Z`),
              validUntil: new Date(`${today}T00:00:00Z`),
            },
          });
          taken = await catalog.takeNextNumber(tx, FiscalDocumentType.CREDIT_NOTE, today);
          throw new Rollback();
        })
        .catch((error: unknown) => {
          if (!(error instanceof Rollback)) throw error;
        });
      expect(taken).toEqual(expect.objectContaining({ prefix: 'NCZ', number: 1 }));
    }
  });
});
