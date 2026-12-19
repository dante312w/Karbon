/**
 * Fecha del negocio (YYYY-MM-DD) en la zona horaria de la configuración. La base de datos trabaja
 * en UTC, así que `CURRENT_DATE` cambia de día a las 7:00 p. m. en Colombia: las fechas del
 * negocio (vigencia de rangos, "hoy" en reportes) se calculan siempre con esta función.
 */
export function businessDate(timezone: string, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
