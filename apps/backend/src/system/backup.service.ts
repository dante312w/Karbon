import { HttpStatus, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  type BackupDto,
  type BackupStatusDto,
  type BackupVerificationDto,
  ErrorCode,
} from '@karbon/types';
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { DomainError, notFound } from '../common/errors/domain-error.js';
import { StorageService } from '../common/storage/storage.service.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { DomainEventsService } from '../modules/realtime/domain-events.service.js';
import { SettingsService } from '../modules/settings/settings.service.js';
import {
  backupFileName,
  backupsToPrune,
  parseBackupFileName,
  pgEnvironment,
} from './backup-files.js';
import { ExternalBackupService } from './external-backup.service.js';
import { MaintenanceModeService } from './maintenance-mode.js';

const run = promisify(execFile);
const TIMEOUT_MS = 10 * 60 * 1000;
const VERIFICATION_FILE = 'verificacion.json';
/** Una base restaurada con menos tablas que esto no es un respaldo útil de Karbon. */
const MIN_TABLES = 10;

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/**
 * Respaldos con pg_dump (formato custom, comprimido) en DATA_DIR/backups: cada noche, al cerrar
 * caja y a pedido, con retención por motivo y copia cifrada a una carpeta externa (ADR 0017).
 * Restaurar pone el servidor en mantenimiento y guarda antes un respaldo del estado actual.
 * Una vez al mes se restaura el último respaldo en una base aparte para comprobar que sirve.
 */
@Injectable()
export class BackupService implements OnModuleInit {
  private readonly logger = new Logger(BackupService.name);
  private readonly directory: string;
  /** Una operación a la vez: dos pg_dump simultáneos solo duplican carga. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly domainEvents: DomainEventsService,
    private readonly settings: SettingsService,
    private readonly external: ExternalBackupService,
    private readonly maintenance: MaintenanceModeService,
    storage: StorageService,
  ) {
    this.directory = storage.path('backups');
  }

  onModuleInit(): void {
    this.domainEvents.on('cash.closed', async () => {
      await this.create('CASH_CLOSE');
    });
  }

  @Cron('0 3 * * *')
  async scheduled(): Promise<void> {
    try {
      await this.create('SCHEDULED');
    } catch (error) {
      this.logger.error(
        `Respaldo nocturno fallido: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** El día 1 de cada mes, después del respaldo nocturno. */
  @Cron('0 5 1 * *')
  async scheduledVerification(): Promise<void> {
    const result = await this.verify();
    if (!result.ok) this.logger.error(`Prueba de restauración fallida: ${result.message}`);
  }

  async list(): Promise<BackupDto[]> {
    await mkdir(this.directory, { recursive: true });
    const backups: BackupDto[] = [];
    for (const fileName of await readdir(this.directory)) {
      const parsed = parseBackupFileName(fileName);
      if (!parsed) continue;
      const { size } = await stat(join(this.directory, fileName));
      backups.push({
        fileName,
        sizeBytes: size,
        createdAt: parsed.createdAt.toISOString(),
        reason: parsed.reason,
      });
    }
    return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async status(): Promise<BackupStatusDto> {
    return { external: await this.external.status(), verification: await this.lastVerification() };
  }

  create(reason: BackupDto['reason']): Promise<BackupDto> {
    return this.exclusive(() => this.dump(reason));
  }

  /** Activa la copia externa y deja allí de inmediato el respaldo más reciente. */
  configureExternal(directory: string, password: string): Promise<void> {
    return this.exclusive(async () => {
      await this.external.configure(directory, password);
      const [latest] = await this.list();
      if (latest) await this.external.copy(join(this.directory, latest.fileName), latest.fileName);
    });
  }

  restore(fileName: string): Promise<void> {
    return this.exclusive(async () => {
      if (!parseBackupFileName(fileName)) throw notFound('El respaldo');
      const source = join(this.directory, fileName);
      await stat(source).catch(() => {
        throw notFound('El respaldo');
      });
      await this.restoreFile(source, fileName);
    });
  }

  /** Restaura una copia externa (por ejemplo en un equipo nuevo) con la clave de respaldos. */
  restoreExternal(fileName: string, password: string): Promise<void> {
    return this.exclusive(async () => {
      const temporary = join(this.directory, 'restaurando-copia-externa.tmp');
      await mkdir(this.directory, { recursive: true });
      try {
        await this.external.decryptTo(fileName, password, temporary);
        await this.restoreFile(temporary, fileName);
      } finally {
        await rm(temporary, { force: true });
      }
    });
  }

  /** Restaura el último respaldo en una base aparte, la revisa y la borra. */
  verify(): Promise<BackupVerificationDto> {
    return this.exclusive(async () => {
      const [latest] = await this.list();
      const result: BackupVerificationDto = latest
        ? await this.verifyFile(latest.fileName)
        : {
            checkedAt: new Date().toISOString(),
            fileName: null,
            ok: false,
            message: 'Aún no hay respaldos para probar',
          };
      await mkdir(this.directory, { recursive: true });
      await writeFile(join(this.directory, VERIFICATION_FILE), JSON.stringify(result, null, 2));
      return result;
    });
  }

  private async restoreFile(source: string, label: string): Promise<void> {
    // Mantenimiento: nadie escribe entre el respaldo previo y la restauración, ni ve datos a medias.
    await this.maintenance.run(async () => {
      await this.dump('PRE_RESTORE');
      await this.tool('pg_restore', [
        '--clean',
        '--if-exists',
        '--no-owner',
        '--single-transaction',
        '--dbname',
        this.databaseName(),
        source,
      ]);
      this.settings.invalidate();
    });
    this.logger.warn(`Base de datos restaurada desde ${label}`);
  }

  private async verifyFile(fileName: string): Promise<BackupVerificationDto> {
    const checkedAt = new Date().toISOString();
    const scratch = `${this.databaseName()}_verificacion`;
    try {
      await this.adminQuery(`DROP DATABASE IF EXISTS ${quoteIdentifier(scratch)} WITH (FORCE)`);
      await this.adminQuery(`CREATE DATABASE ${quoteIdentifier(scratch)}`);
      await this.tool('pg_restore', [
        '--no-owner',
        '--exit-on-error',
        '--dbname',
        scratch,
        join(this.directory, fileName),
      ]);
      const { tables, migrations } = await this.inspect(scratch);
      const ok = tables >= MIN_TABLES && migrations > 0;
      return {
        checkedAt,
        fileName,
        ok,
        message: ok
          ? `Se restauró en una base de prueba: ${String(tables)} tablas y ${String(migrations)} migraciones`
          : `El respaldo restauró solo ${String(tables)} tablas y ${String(migrations)} migraciones`,
      };
    } catch (error) {
      return {
        checkedAt,
        fileName,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
    } finally {
      await this.adminQuery(
        `DROP DATABASE IF EXISTS ${quoteIdentifier(scratch)} WITH (FORCE)`,
      ).catch((error: unknown) => {
        this.logger.warn(`No se pudo borrar la base de prueba ${scratch}: ${String(error)}`);
      });
    }
  }

  private async inspect(database: string): Promise<{ tables: number; migrations: number }> {
    const client = new pg.Client({ connectionString: this.urlFor(database) });
    await client.connect();
    try {
      const tables = await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'",
      );
      const migrations = await client.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL',
      );
      return { tables: tables.rows[0]?.count ?? 0, migrations: migrations.rows[0]?.count ?? 0 };
    } finally {
      await client.end();
    }
  }

  /** CREATE/DROP DATABASE no se pueden hacer conectado a la base afectada: se usa `postgres`. */
  private async adminQuery(sql: string): Promise<void> {
    const client = new pg.Client({ connectionString: this.urlFor('postgres') });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  }

  private async lastVerification(): Promise<BackupVerificationDto | null> {
    try {
      return JSON.parse(
        await readFile(join(this.directory, VERIFICATION_FILE), 'utf8'),
      ) as BackupVerificationDto;
    } catch {
      return null;
    }
  }

  private async dump(reason: BackupDto['reason']): Promise<BackupDto> {
    await mkdir(this.directory, { recursive: true });
    const createdAt = new Date();
    const fileName = backupFileName(reason, createdAt);
    const target = join(this.directory, fileName);
    await this.tool('pg_dump', ['--format=custom', '--no-owner', '--file', target]);
    const { size } = await stat(target);
    await this.external.copy(target, fileName);
    await this.prune();
    this.logger.log(`Respaldo ${fileName} (${String(Math.round(size / 1024))} KB)`);
    return { fileName, sizeBytes: size, createdAt: createdAt.toISOString(), reason };
  }

  private async prune(): Promise<void> {
    const backups = (await this.list()).map((backup) => ({
      fileName: backup.fileName,
      reason: backup.reason,
      createdAt: new Date(backup.createdAt),
    }));
    for (const fileName of backupsToPrune(backups)) {
      await rm(join(this.directory, fileName), { force: true });
    }
  }

  private async tool(name: 'pg_dump' | 'pg_restore', args: string[]): Promise<void> {
    const binDir = this.config.get('PG_BIN_DIR', { infer: true });
    const executable = `${name}${process.platform === 'win32' ? '.exe' : ''}`;
    try {
      await run(binDir ? join(binDir, executable) : executable, args, {
        env: { ...process.env, ...pgEnvironment(this.databaseUrl()) },
        timeout: TIMEOUT_MS,
        windowsHide: true,
      });
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      throw new DomainError(
        ErrorCode.BACKUP_UNAVAILABLE,
        missing
          ? `No se encontró ${name}. Configura PG_BIN_DIR con la carpeta bin de PostgreSQL.`
          : `${name} falló: ${error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error)}`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  private databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }

  private databaseName(): string {
    return pgEnvironment(this.databaseUrl()).PGDATABASE ?? '';
  }

  /** La misma conexión que DATABASE_URL, sin parámetros de Prisma, hacia otra base. */
  private urlFor(database: string): string {
    const url = new URL(this.databaseUrl());
    url.pathname = `/${database}`;
    url.search = '';
    return url.toString();
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
