/**
 * Utilidades puras del portal del socio.
 *
 * El portal se activa con un código de un solo uso que entrega el gimnasio.
 * Este archivo no depende de servidor para poder probarse de forma aislada.
 */

/** Alfabeto sin caracteres ambiguos (0/O, 1/I) para leer el código en voz alta. */
export const PORTAL_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const PORTAL_CODE_LENGTH = 12
export const PORTAL_INVITE_DAYS = 14

const CODE_SET = new Set(PORTAL_CODE_ALPHABET)

/**
 * Normaliza un código pegado por el socio. Acepta mayúsculas, minúsculas,
 * espacios y guiones, pero exige la longitud y el alfabeto exactos.
 */
export function normalizePortalCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (normalized.length !== PORTAL_CODE_LENGTH) return null
  if (![...normalized].every(char => CODE_SET.has(char))) return null
  return normalized
}

/** Presenta el código en bloques de cuatro para leerlo y compartirlo mejor. */
export function formatPortalCode(code: string): string {
  return code.replace(/(.{4})/g, '$1-').replace(/-$/, '')
}

export type PortalMembershipStatus = 'active' | 'expired' | 'upcoming' | 'paused' | 'cancelled'

/**
 * Estado visible de una membresía según sus fechas y el estado persistido.
 * `today` debe venir en la zona horaria del gimnasio (YYYY-MM-DD).
 */
export function membershipPortalStatus(
  assignment: { startsOn: string; endsOn: string; status: string },
  today: string,
): PortalMembershipStatus {
  if (assignment.status === 'cancelled') return 'cancelled'
  if (assignment.status !== 'active') return 'paused'
  if (assignment.endsOn < today) return 'expired'
  if (assignment.startsOn > today) return 'upcoming'
  return 'active'
}

/** Días calendario entre dos fechas ISO (YYYY-MM-DD). */
export function daysBetweenIsoDates(from: string, to: string): number {
  const fromTime = new Date(`${from}T12:00:00Z`).getTime()
  const toTime = new Date(`${to}T12:00:00Z`).getTime()
  return Math.round((toTime - fromTime) / 86_400_000)
}

/** Porcentaje transcurrido de una membresía, acotado entre 0 y 100. */
export function membershipProgress(startsOn: string, endsOn: string, today: string): number {
  const total = daysBetweenIsoDates(startsOn, endsOn)
  if (total <= 0) return 100
  const elapsed = daysBetweenIsoDates(startsOn, today)
  return Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)))
}

const BLOCKED_NEXT_PREFIXES = ['/sign-in', '/sign-up', '/api']

/**
 * Evita redirecciones abiertas al volver del inicio de sesión. Sólo acepta
 * rutas internas y descarta las pantallas de autenticación para no crear bucles.
 */
export function safeInternalPath(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string') return fallback
  const path = value.trim()
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return fallback
  if (BLOCKED_NEXT_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`))) {
    return fallback
  }
  return path
}
