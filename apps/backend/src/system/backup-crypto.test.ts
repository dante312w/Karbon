import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BackupPasswordError,
  decryptFile,
  deriveKey,
  encryptFile,
  newSalt,
} from './backup-crypto.js';

const PASSWORD = 'clave de respaldos del local';

describe('cifrado de copias externas', () => {
  let dir: string;
  let plain: Buffer;
  let encrypted: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'karbon-crypto-'));
    // Más grande que un bloque de lectura de stream (64 KB) para cruzar varios trozos.
    plain = randomBytes(300 * 1024);
    await writeFile(join(dir, 'respaldo.dump'), plain);
    const salt = newSalt();
    encrypted = join(dir, 'respaldo.dump.kbk');
    await encryptFile(join(dir, 'respaldo.dump'), encrypted, await deriveKey(PASSWORD, salt), salt);
  }, 30_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('el archivo cifrado no contiene los datos en claro', async () => {
    const bytes = await readFile(encrypted);
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('KRBK');
    expect(bytes.includes(plain.subarray(1000, 1064))).toBe(false);
  });

  it('con la clave correcta se recupera idéntico', async () => {
    const target = join(dir, 'recuperado.dump');
    await decryptFile(encrypted, target, PASSWORD);
    expect((await readFile(target)).equals(plain)).toBe(true);
  }, 30_000);

  it('con otra clave falla y no deja archivo a medias', async () => {
    const target = join(dir, 'clave-mala.dump');
    await expect(decryptFile(encrypted, target, 'otra clave cualquiera')).rejects.toBeInstanceOf(
      BackupPasswordError,
    );
    await expect(stat(target)).rejects.toThrow();
  }, 30_000);

  it('detecta un archivo alterado', async () => {
    const bytes = await readFile(encrypted);
    bytes[bytes.length - 100] = (bytes[bytes.length - 100] ?? 0) ^ 0xff;
    const tampered = join(dir, 'alterado.kbk');
    await writeFile(tampered, bytes);
    await expect(
      decryptFile(tampered, join(dir, 'alterado.dump'), PASSWORD),
    ).rejects.toBeInstanceOf(BackupPasswordError);
  }, 30_000);

  it('rechaza archivos que no son copias de Karbon', async () => {
    const foreign = join(dir, 'ajeno.kbk');
    await writeFile(foreign, randomBytes(200));
    await expect(decryptFile(foreign, join(dir, 'ajeno.dump'), PASSWORD)).rejects.toBeInstanceOf(
      BackupPasswordError,
    );
  });
});
