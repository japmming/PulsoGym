/** Reglas puras de limitación de intentos compartidas por las acciones sensibles. */

export const RATE_LIMIT_WINDOW_MS = 10 * 60_000
export const PORTAL_ACTIVATION_MAX_ATTEMPTS = 8
export const CASH_PIN_MAX_ATTEMPTS = 8

export type RateLimitRow = { count: number } | null

/**
 * Evalúa el contador atómico devuelto por la base de datos.
 * `null` significa que no había fila y que esta petición creó el contador en 1.
 */
export function rateLimitAllows(row: RateLimitRow, maxAttempts: number): boolean {
  return (row?.count ?? 1) <= maxAttempts
}

/** Construye una clave acotada y sin caracteres de control para la tabla `rateLimit`. */
export function rateLimitKey(scope: string, actorId: string): string {
  const cleanScope = scope.replace(/[^a-z0-9:_-]/gi, '').slice(0, 40)
  const cleanActor = actorId.replace(/[^a-z0-9:_-]/gi, '').slice(0, 120)
  return `${cleanScope}:${cleanActor}`
}
