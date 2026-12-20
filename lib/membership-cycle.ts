/**
 * Reglas puras del ciclo de una membresía.
 *
 * El punto crítico es no perder días: si un socio renueva antes de que venza
 * su plan, el nuevo periodo debe empezar al día siguiente del vencimiento y no
 * en la fecha en que pagó. Estas funciones no tocan la base de datos ni
 * dependen de otros módulos para poder probarse de forma aislada.
 */

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Suma o resta días calendario a una fecha ISO (YYYY-MM-DD). */
export function addDaysIso(iso: string, days: number): string {
  if (!isValidIsoDate(iso) || !Number.isInteger(days)) {
    throw new Error('Invalid membership dates')
  }
  const date = new Date(`${iso}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Devuelve la fecha ISO más reciente entre dos fechas válidas. */
export function laterIsoDate(a: string, b: string): string {
  return a >= b ? a : b
}

/** Día siguiente a una fecha ISO. */
export function dayAfterIso(iso: string): string {
  return addDaysIso(iso, 1)
}

/**
 * Fecha de inicio efectiva de una renovación o asignación.
 *
 * - Si hay una membresía vigente (`currentEndsOn >= today`), el nuevo periodo
 *   arranca al día siguiente de su vencimiento para no perder días.
 * - Si la persona pidió una fecha posterior, se respeta para dejar un hueco.
 * - Sin membresía vigente, se usa la fecha pedida (o hoy si falta).
 */
export function renewalStartDate(
  currentEndsOn: string | null,
  today: string,
  requestedStart: string,
): string {
  if (!isValidIsoDate(today)) throw new Error('Invalid membership dates')
  const requested = isValidIsoDate(requestedStart) ? requestedStart : today
  if (currentEndsOn && isValidIsoDate(currentEndsOn) && currentEndsOn >= today) {
    return laterIsoDate(dayAfterIso(currentEndsOn), requested)
  }
  return requested
}

/** Vencimiento de un periodo que empieza en `startsOn`. */
export function renewalEndDate(startsOn: string, durationDays: number): string {
  if (!isValidIsoDate(startsOn) || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3660) {
    throw new Error('Invalid membership dates')
  }
  return addDaysIso(startsOn, durationDays - 1)
}

/** Días calendario que una membresía estuvo congelada. */
export function pausedDayCount(pausedOn: string | null, resumeOn: string): number {
  if (!pausedOn || !isValidIsoDate(pausedOn) || !isValidIsoDate(resumeOn)) return 0
  const from = new Date(`${pausedOn}T12:00:00Z`).getTime()
  const to = new Date(`${resumeOn}T12:00:00Z`).getTime()
  return Math.max(0, Math.round((to - from) / 86_400_000))
}

/** Extiende el vencimiento por la cantidad de días congelados. */
export function extendMembershipEnd(endsOn: string, days: number): string {
  return addDaysIso(endsOn, Math.max(0, days))
}
