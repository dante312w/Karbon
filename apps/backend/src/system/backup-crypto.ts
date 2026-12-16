import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

/**
 * Cifrado de las copias externas (KRB-12, ADR 0017): AES-256-GCM con una clave derivada con
 * scrypt de la clave de respaldos que elige el administrador. Formato del archivo `.kbk`:
 *
 *   "KRBK" | versión (1 byte) | sal (16) | IV (12) | datos cifrados | etiqueta GCM (16)
 *
 * La sal viaja en el archivo: en un equipo nuevo basta la clave para abrirlo.
 */

const MAGIC = Buffer.from('KRBK', 'ascii');
const VERSION = 1;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + 1 + SALT_BYTES + IV_BYTES;
const KEY_BYTES = 32;
/** ~64 MB y unas décimas de segundo por intento: caro para adivinar, aceptable al restaurar. */
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 } as const;

export const MIN_BACKUP_PASSWORD_LENGTH = 12;

export class BackupPasswordError extends Error {
  constructor() {
    super('La clave de respaldos no abre este archivo, o el archivo está dañado');
    this.name = 'BackupPasswordError';
  }
}

export function newSalt(): Buffer {
  return randomBytes(SALT_BYTES);
}

export function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, KEY_BYTES, SCRYPT, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

/** Cifra `source` en `target` con una clave ya derivada (la sal es la que la produjo). */
export async function encryptFile(
  source: string,
  target: string,
  key: Buffer,
  salt: Buffer,
): Promise<void> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const output = createWriteStream(target);
  output.write(Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv]));
  try {
    await pipeline(createReadStream(source), cipher, output, { end: false });
    await new Promise<void>((resolve, reject) => {
      output.end(cipher.getAuthTag(), (error?: Error | null) => {
        if (error) reject(error);
        else resolve();
      });
    });
  } catch (error) {
    output.destroy();
    await rm(target, { force: true });
    throw error;
  }
}

/** Lee la cabecera: la sal y el IV del archivo, o error si no es una copia de Karbon. */
async function readHeader(source: string): Promise<{ salt: Buffer; iv: Buffer; size: number }> {
  const file = await open(source, 'r');
  try {
    const { size } = await file.stat();
    if (size < HEADER_BYTES + TAG_BYTES) throw new BackupPasswordError();
    const header = Buffer.alloc(HEADER_BYTES);
    await file.read(header, 0, HEADER_BYTES, 0);
    if (!timingSafeEqual(header.subarray(0, MAGIC.length), MAGIC) || header[4] !== VERSION) {
      throw new BackupPasswordError();
    }
    const saltStart = MAGIC.length + 1;
    return {
      salt: header.subarray(saltStart, saltStart + SALT_BYTES),
      iv: header.subarray(saltStart + SALT_BYTES, HEADER_BYTES),
      size,
    };
  } finally {
    await file.close();
  }
}

async function readTag(source: string, size: number): Promise<Buffer> {
  const file = await open(source, 'r');
  try {
    const tag = Buffer.alloc(TAG_BYTES);
    await file.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
    return tag;
  } finally {
    await file.close();
  }
}

/**
 * Descifra con la clave escrita por el usuario. GCM verifica la integridad al final: con una
 * clave equivocada o un archivo alterado no queda nada en `target`.
 */
export async function decryptFile(source: string, target: string, password: string): Promise<void> {
  const { salt, iv, size } = await readHeader(source);
  const key = await deriveKey(password, salt);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(await readTag(source, size));
  try {
    await pipeline(
      createReadStream(source, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }),
      decipher,
      createWriteStream(target),
    );
  } catch (error) {
    await rm(target, { force: true });
    if (error instanceof Error && /authenticate/i.test(error.message)) {
      throw new BackupPasswordError();
    }
    throw error;
  }
}
