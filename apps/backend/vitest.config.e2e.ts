import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Nest y class-validator leen metadatos de decoradores (en producción lo importa main.ts).
    setupFiles: ['reflect-metadata'],
    include: ['test/**/*.e2e.test.ts'],
    // La configuración se valida al importar AppModule: el entorno de prueba se fija aquí.
    // Desarrollo: las apps las sirve Vite en sus puertos, no este servidor.
    env: {
      // Prisma se sustituye por un doble en las pruebas: la URL solo debe pasar la validación.
      DATABASE_URL: 'postgresql://karbon:karbon@localhost:5432/karbon',
      JWT_SECRET: 'secreto-de-pruebas-e2e-con-mas-de-32-caracteres',
      DEV_MOBILE_PORT: '5174',
      DEV_DESKTOP_PORT: '5173',
      CLIENT_MOBILE_DIR: '',
      CLIENT_DESKTOP_DIR: '',
    },
  },
});
