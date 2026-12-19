import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Sesión siempre en UTC. El adaptador de Prisma envía las fechas como texto sin zona horaria, y
 * PostgreSQL las interpreta en la zona de la sesión: con el servidor en hora de Colombia (lo que
 * hace `initdb` en un PC de caja) cada fecha guardada quedaba 5 horas adelantada. Ver ADR 0020.
 */
export const UTC_SESSION_OPTIONS = '-c TimeZone=UTC';

export function createPgAdapter(connectionString: string): PrismaPg {
  return new PrismaPg({ connectionString, options: UTC_SESSION_OPTIONS });
}
