import { describe, expect, it } from 'vitest';
import { hashSecret, verifySecret } from './secret-hasher.js';

// bcryptjs es JavaScript puro de un solo hilo: con el costo real de producción (12), las cuatro
// operaciones tardan más de 5 s en los runners de GitHub. Se amplía el límite en lugar de bajar el
// costo, porque esta prueba es la que garantiza que producción use 12.
const BCRYPT_TEST_TIMEOUT_MS = 30_000;

describe('secret-hasher', () => {
  it(
    'genera hashes bcrypt con sal distinta y los verifica',
    async () => {
      const [first, second] = await Promise.all([hashSecret('1234'), hashSecret('1234')]);
      expect(first).toMatch(/^\$2[aby]\$12\$/);
      expect(first).not.toBe(second);
      await expect(verifySecret('1234', first)).resolves.toBe(true);
      await expect(verifySecret('4321', first)).resolves.toBe(false);
    },
    BCRYPT_TEST_TIMEOUT_MS,
  );
});
