import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageService } from '../common/storage/storage.service.js';
import { backupFileName, RETENTION } from './backup-files.js';
import { ExternalBackupService } from './external-backup.service.js';

const PASSWORD = 'clave-de-respaldos-segura';

describe('ExternalBackupService', () => {
  let root: string;
  let dataDir: string;
  let usb: string;
  let service: ExternalBackupService;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'karbon-externo-'));
    dataDir = join(root, 'data');
    usb = join(root, 'usb');
    await mkdir(join(dataDir, 'backups'), { recursive: true });
    await mkdir(usb);
    const storage = {
      dataDir,
      path: (...segments: string[]) => join(dataDir, ...segments),
    } as unknown as StorageService;
    service = new ExternalBackupService(storage);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function localBackup(date: Date, reason: 'SCHEDULED' | 'MANUAL' = 'MANUAL') {
    const fileName = backupFileName(reason, date);
    const path = join(dataDir, 'backups', fileName);
    const content = randomBytes(4096);
    await writeFile(path, content);
    return { fileName, path, content };
  }

  it('sin configurar no copia ni lista nada', async () => {
    const backup = await localBackup(new Date());
    await service.copy(backup.path, backup.fileName);
    expect(await readdir(usb)).toEqual([]);
    expect(await service.list()).toEqual([]);
    expect((await service.status()).configured).toBe(false);
  });

  it('valida la clave y la carpeta', async () => {
    await expect(service.configure(usb, 'corta')).rejects.toThrow(/al menos 12/);
    await expect(service.configure('relativa/usb', PASSWORD)).rejects.toThrow(/ruta completa/);
    await expect(service.configure(join(root, 'no-existe'), PASSWORD)).rejects.toThrow(/no existe/);
    await expect(service.configure(join(dataDir, 'backups'), PASSWORD)).rejects.toThrow(
      /fuera de los datos/,
    );
  });

  it('copia cifrado, lista y recupera con la clave', async () => {
    await service.configure(usb, PASSWORD);
    const backup = await localBackup(new Date('2026-12-16T03:00:00Z'));
    await service.copy(backup.path, backup.fileName);

    const [external] = await service.list();
    expect(external?.fileName).toBe(`${backup.fileName}.kbk`);
    expect(external?.reason).toBe('MANUAL');
    const raw = await readFile(join(usb, `${backup.fileName}.kbk`));
    expect(raw.includes(backup.content.subarray(0, 64))).toBe(false);

    const restored = join(root, 'restaurado.dump');
    await service.decryptTo(`${backup.fileName}.kbk`, PASSWORD, restored);
    expect((await readFile(restored)).equals(backup.content)).toBe(true);

    await expect(
      service.decryptTo(`${backup.fileName}.kbk`, 'clave equivocada!!', join(root, 'x.dump')),
    ).rejects.toMatchObject({ code: 'BACKUP_PASSWORD_INVALID' });
    await expect(service.decryptTo('../../secreto.kbk', PASSWORD, restored)).rejects.toThrow(
      /no existe/,
    );

    const status = await service.status();
    expect(status).toMatchObject({ configured: true, directory: usb, lastError: null });
    expect(status.lastCopyAt).not.toBeNull();
  }, 60_000);

  it('si la USB no está, registra el error sin fallar el respaldo', async () => {
    await service.configure(usb, PASSWORD);
    await rm(usb, { recursive: true });
    const backup = await localBackup(new Date());
    await expect(service.copy(backup.path, backup.fileName)).resolves.toBeUndefined();
    expect((await service.status()).lastError).toMatch(/no está disponible/);
  }, 30_000);

  it('aplica la retención también en la carpeta externa', async () => {
    await service.configure(usb, PASSWORD);
    const total = RETENTION.MANUAL + 2;
    for (let index = 0; index < total; index += 1) {
      const backup = await localBackup(new Date(Date.UTC(2026, 11, 1 + index, 3)));
      await service.copy(backup.path, backup.fileName);
    }
    expect((await readdir(usb)).filter((name) => name.endsWith('.kbk'))).toHaveLength(
      RETENTION.MANUAL,
    );
  }, 60_000);
});
