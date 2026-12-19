import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/database/migrator.js';
import { recreateDatabase, testDatabaseUrl } from './integration/database.js';

const MIGRATIONS_DIR = fileURLToPath(new URL('../prisma/migrations', import.meta.url));
const DATABASE_URL = testDatabaseUrl('karbon_invoice_unique_test');
const MIGRATION = '20261216120000_invoice_single_active_document';

const ORDER_A = '00000000-0000-7000-8000-0000000000a1';
const ORDER_B = '00000000-0000-7000-8000-0000000000b1';

/**
 * Índice único de documento vigente por pedido (KRB-02): una instalación que ya tiene
 * documentos duplicados de antes de la corrección se actualiza sin fallar, conserva el primero
 * y anula los demás con constancia en la auditoría.
 */
describe('migración: un documento vigente por pedido', () => {
  let client: pg.Client;
  let previousDir: string;

  const rows = async <T extends pg.QueryResultRow>(sql: string): Promise<T[]> =>
    (await client.query<T>(sql)).rows;
  const insertInvoice = (
    orderId: string,
    type: string,
    number: number,
    status = 'ISSUED',
    minutesAgo = 0,
  ): Promise<pg.QueryResult> =>
    client.query(
      `INSERT INTO invoices (id, order_id, numbering_range_id, issued_by_id, document_type, status,
         prefix, number, subtotal, tax_total, total, currency, issued_at, updated_at)
       VALUES (uuidv7(), $1, (SELECT id FROM numbering_ranges WHERE document_type = $2::fiscal_document_type),
         (SELECT id FROM users LIMIT 1), $2::fiscal_document_type, $3::invoice_status,
         CASE WHEN $2 = 'RECEIPT' THEN 'T' ELSE 'P' END, $4, 10000, 0, 10000, 'COP',
         now() - make_interval(mins => $5), now())`,
      [orderId, type, status, number, minutesAgo],
    );
  const invoices = (): Promise<{ number: string; status: string; voided: boolean }[]> =>
    rows(`SELECT prefix || number AS number, status::text, voided_at IS NOT NULL AS voided
          FROM invoices ORDER BY prefix, number`);

  beforeAll(async () => {
    // Una instalación como la de hoy: todas las migraciones menos la nueva.
    previousDir = await mkdtemp(join(tmpdir(), 'karbon-migrations-'));
    const names = (await readdir(MIGRATIONS_DIR, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name !== MIGRATION)
      .map((entry) => entry.name);
    for (const name of names) {
      await cp(join(MIGRATIONS_DIR, name), join(previousDir, name), { recursive: true });
    }
    await recreateDatabase(DATABASE_URL);
    await migrate(DATABASE_URL, previousDir);
    client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();

    await client.query(`
      INSERT INTO roles (id, code, name, updated_at) VALUES (uuidv7(), 'ADMIN', 'Administrador', now());
      INSERT INTO users (id, role_id, name, username, password_hash, updated_at)
        VALUES (uuidv7(), (SELECT id FROM roles LIMIT 1), 'Caja', 'caja', 'x', now());
      INSERT INTO orders (id, waiter_id, updated_at) VALUES
        ('${ORDER_A}', (SELECT id FROM users LIMIT 1), now()),
        ('${ORDER_B}', (SELECT id FROM users LIMIT 1), now());
      INSERT INTO numbering_ranges (id, document_type, prefix, range_from, range_to, next_number, updated_at) VALUES
        (uuidv7(), 'RECEIPT', 'T', 1, 1000, 10, now()),
        (uuidv7(), 'POS_EQUIVALENT', 'P', 1, 1000, 10, now());
    `);
    // Pedido A: dos tiquetes vigentes (la carrera de KRB-02) y un documento equivalente.
    await insertInvoice(ORDER_A, 'RECEIPT', 1, 'ISSUED', 2);
    await insertInvoice(ORDER_A, 'RECEIPT', 2, 'ISSUED', 1);
    await insertInvoice(ORDER_A, 'POS_EQUIVALENT', 1);
    // Pedido B: un tiquete anulado y otro vigente, lo normal tras anular y volver a emitir.
    await insertInvoice(ORDER_B, 'RECEIPT', 3, 'VOIDED', 5);
    await insertInvoice(ORDER_B, 'RECEIPT', 4);
  });

  afterAll(async () => {
    await client.end();
    await rm(previousDir, { recursive: true, force: true });
  });

  it('conserva el primer documento, anula el duplicado y lo deja en la auditoría', async () => {
    const result = await migrate(DATABASE_URL, MIGRATIONS_DIR);
    expect(result.applied).toEqual([MIGRATION]);

    expect(await invoices()).toEqual([
      { number: 'P1', status: 'ISSUED', voided: false },
      { number: 'T1', status: 'ISSUED', voided: false },
      { number: 'T2', status: 'VOIDED', voided: true },
      { number: 'T3', status: 'VOIDED', voided: false },
      { number: 'T4', status: 'ISSUED', voided: false },
    ]);
    const audit = await rows<{ user_id: string | null; metadata: Record<string, unknown> }>(
      `SELECT user_id, metadata FROM audit_logs WHERE action = 'invoice.void'`,
    );
    expect(audit).toEqual([
      {
        user_id: null,
        metadata: {
          number: 'T2',
          reason: 'Documento duplicado del mismo pedido; queda vigente T1',
          automatic: true,
        },
      },
    ]);
  });

  it('la base rechaza un segundo documento vigente, pero acepta uno anulado', async () => {
    await expect(insertInvoice(ORDER_A, 'RECEIPT', 5)).rejects.toThrow(
      /invoices_order_document_active_key/,
    );
    await insertInvoice(ORDER_A, 'RECEIPT', 6, 'VOIDED');
    await insertInvoice(ORDER_B, 'POS_EQUIVALENT', 2);
  });

  it('down.sql quita el índice y la migración se puede volver a aplicar', async () => {
    await client.query('BEGIN');
    await client.query(await readFile(join(MIGRATIONS_DIR, MIGRATION, 'down.sql'), 'utf8'));
    await client.query('COMMIT');
    await insertInvoice(ORDER_A, 'RECEIPT', 7);
    expect((await invoices()).find((invoice) => invoice.number === 'T2')?.status).toBe('VOIDED');

    const again = await migrate(DATABASE_URL, MIGRATIONS_DIR);
    expect(again.applied).toEqual([MIGRATION]);
    expect((await invoices()).find((invoice) => invoice.number === 'T7')?.status).toBe('VOIDED');
  });
});
