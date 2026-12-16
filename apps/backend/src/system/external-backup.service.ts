import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { type BackupDto, ErrorCode, type ExternalBackupStatusDto } from '@karbon/types';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { badRequest, DomainError, notFound } from '../common/errors/domain-error.js';
import { StorageService } from '../common/storage/storage.service.js';
import {
  BackupPasswordError,
  decryptFile,
  deriveKey,
  encryptFile,
  MIN_BACKUP_PASSWORD_LENGTH,
  newSalt,
} from './backup-crypto.js';
import { backupsToPrune, parseBackupFileName } from './backup-files.js';

/** Extensión de las copias cifradas: `karbon-20261216-030000-programado.dump.kbk`. */
export const ENCRYPTED_EXTENSION = '.kbk';
const CONFIG_FILE = 'backup-external.json';

/**
 * Configuración guardada en DATA_DIR (archivo 0600). Se guarda la clave DERIVADA, no la que
 * escribió el administrador: el servidor la necesita para cifrar cada noche sin preguntar.
 * Protege la copia si se pierde la USB; no protege contra quien ya controla este equipo.
 */
interface ExternalConfig {
  directory: string;
  salt: string;
  key: string;
  lastCopyAt: string | null;
  lastError: string | null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && 'code' in error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return 'La carpeta no está disponible (¿la USB está conectada?)';
    if (code === 'ENOSPC') return 'No hay espacio suficiente en la carpeta de respaldos';
    if (code === 'EACCES' || code === 'EPERM') return 'No hay permiso para escribir en la carpeta';
  }
  return error instanceof Error ? error.message : String(error);
}

/** Copia cifrada de cada respaldo en una carpeta externa (KRB-12, ADR 0017). */
@Injectable()
export class ExternalBackupService {
  private readonly logger = new Logger(ExternalBackupService.name);
  private readonly configFile: string;
  private readonly dataDir: string;

  constructor(storage: StorageService) {
    this.dataDir = storage.dataDir;
    this.configFile = storage.path(CONFIG_FILE);
  }

  async status(): Promise<ExternalBackupStatusDto> {
    const config = await this.load();
    if (!config) {
      return {
        configured: false,
        directory: null,
        sameDiskAsData: false,
        lastCopyAt: null,
        lastError: null,
      };
    }
    return {
      configured: true,
      directory: config.directory,
      sameDiskAsData: await this.sameDiskAsData(config.directory),
      lastCopyAt: config.lastCopyAt,
      lastError: config.lastError,
    };
  }

  async configure(directory: string, password: string): Promise<void> {
    if (password.length < MIN_BACKUP_PASSWORD_LENGTH) {
      throw badRequest(
        `La clave de respaldos debe tener al menos ${String(MIN_BACKUP_PASSWORD_LENGTH)} caracteres`,
      );
    }
    const target = await this.validateDirectory(directory.trim());
    const salt = newSalt();
    const key = await deriveKey(password, salt);
    await this.save({
      directory: target,
      salt: salt.toString('hex'),
      key: key.toString('hex'),
      lastCopyAt: null,
      lastError: null,
    });
    this.logger.log(`Copia externa de respaldos en ${target}`);
  }

  async disable(): Promise<void> {
    await rm(this.configFile, { force: true });
    this.logger.log('Copia externa de respaldos desactivada');
  }

  /**
   * Cifra y copia un respaldo recién hecho. Nunca falla hacia afuera: si la USB no está, el
   * respaldo local queda igual y el error se muestra en Configuración → Sistema.
   */
  async copy(source: string, fileName: string): Promise<void> {
    const config = await this.load();
    if (!config) return;
    const target = join(config.directory, `${fileName}${ENCRYPTED_EXTENSION}`);
    const partial = `${target}.parcial`;
    try {
      await encryptFile(
        source,
        partial,
        Buffer.from(config.key, 'hex'),
        Buffer.from(config.salt, 'hex'),
      );
      // Renombrar al final: una copia a medias (USB retirada) nunca parece válida.
      await rename(partial, target);
      await this.prune(config.directory);
      await this.save({ ...config, lastCopyAt: new Date().toISOString(), lastError: null });
    } catch (error) {
      await rm(partial, { force: true }).catch(() => undefined);
      const message = errorMessage(error);
      this.logger.error(`Copia externa de ${fileName} fallida: ${message}`);
      await this.save({ ...config, lastError: message });
    }
  }

  async list(): Promise<BackupDto[]> {
    const config = await this.load();
    if (!config) return [];
    let names: string[];
    try {
      names = await readdir(config.directory);
    } catch (error) {
      throw new DomainError(
        ErrorCode.BACKUP_UNAVAILABLE,
        errorMessage(error),
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const backups: BackupDto[] = [];
    for (const name of names) {
      const parsed = this.parse(name);
      if (!parsed) continue;
      const { size } = await stat(join(config.directory, name));
      backups.push({
        fileName: name,
        sizeBytes: size,
        createdAt: parsed.createdAt.toISOString(),
        reason: parsed.reason,
      });
    }
    return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Descifra una copia externa en `target` con la clave que escribe el administrador. */
  async decryptTo(fileName: string, password: string, target: string): Promise<void> {
    const config = await this.load();
    if (!config || !this.parse(fileName)) throw notFound('La copia externa');
    const source = join(config.directory, fileName);
    await stat(source).catch(() => {
      throw notFound('La copia externa');
    });
    try {
      await decryptFile(source, target, password);
    } catch (error) {
      if (error instanceof BackupPasswordError) {
        throw new DomainError(ErrorCode.BACKUP_PASSWORD_INVALID, error.message);
      }
      throw error;
    }
  }

  /** Solo nombres generados por el sistema: evita leer rutas arbitrarias. */
  private parse(name: string): ReturnType<typeof parseBackupFileName> {
    if (!name.endsWith(ENCRYPTED_EXTENSION)) return null;
    return parseBackupFileName(name.slice(0, -ENCRYPTED_EXTENSION.length));
  }

  private async prune(directory: string): Promise<void> {
    const encrypted = (await readdir(directory)).flatMap((fileName) => {
      const parsed = this.parse(fileName);
      return parsed ? [{ fileName, ...parsed }] : [];
    });
    for (const fileName of backupsToPrune(encrypted)) {
      await rm(join(directory, fileName), { force: true });
    }
  }

  private async validateDirectory(directory: string): Promise<string> {
    if (!directory || !isAbsolute(directory)) {
      throw badRequest('Indica la ruta completa de la carpeta, por ejemplo E:\\Respaldos Karbon');
    }
    const target = resolve(directory);
    const inside = relative(this.dataDir, target);
    if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) {
      throw badRequest('Elige una carpeta fuera de los datos de Karbon (idealmente una USB)');
    }
    const info = await stat(target).catch(() => null);
    if (!info?.isDirectory()) throw badRequest('La carpeta no existe o no está conectada');
    const probe = join(target, '.karbon-prueba-escritura');
    try {
      await writeFile(probe, 'ok');
      await rm(probe, { force: true });
    } catch {
      throw badRequest('Karbon no puede escribir en esa carpeta');
    }
    return target;
  }

  private async sameDiskAsData(directory: string): Promise<boolean> {
    try {
      const [external, data] = await Promise.all([stat(directory), stat(this.dataDir)]);
      return external.dev === data.dev;
    } catch {
      return false;
    }
  }

  private async load(): Promise<ExternalConfig | null> {
    try {
      return JSON.parse(await readFile(this.configFile, 'utf8')) as ExternalConfig;
    } catch {
      return null;
    }
  }

  private async save(config: ExternalConfig): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await writeFile(this.configFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  }
}
