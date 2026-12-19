import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { backupFileName, pgEnvironment } from '../system/backup-files.js';

const run = promisify(execFile);
const TIMEOUT_MS = 10 * 60 * 1000;

export interface PreUpdateBackupConfig {
  databaseUrl: string;
  dataDir: string;
  pgBinDir: string;
}

/**
 * Respaldo "antes de actualizar" (ADR 0025): una versión nueva trae migraciones y algunas
 * corrigen datos. Se guarda junto a los demás respaldos, así se puede volver atrás desde
 * Configuración → Sistema. Devuelve el archivo creado.
 */
export async function backupBeforeUpdate(config: PreUpdateBackupConfig): Promise<string> {
  const dataDir = isAbsolute(config.dataDir) ? config.dataDir : resolve(config.dataDir);
  const directory = join(dataDir, 'backups');
  await mkdir(directory, { recursive: true });
  const fileName = backupFileName('PRE_UPDATE', new Date());
  const executable = `pg_dump${process.platform === 'win32' ? '.exe' : ''}`;
  await run(
    config.pgBinDir ? join(config.pgBinDir, executable) : executable,
    ['--format=custom', '--no-owner', '--file', join(directory, fileName)],
    {
      env: { ...process.env, ...pgEnvironment(config.databaseUrl) },
      timeout: TIMEOUT_MS,
      windowsHide: true,
    },
  );
  return fileName;
}
