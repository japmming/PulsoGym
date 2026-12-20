/** Reglas puras de créditos y cierre de lista de espera de clases. */

export const WAITLIST_CLOSE_MINUTES = 60

/** `null` significa que el plan no limita créditos. */
export function creditsRemaining(allowed: number | null, used: number) {
  if (allowed === null) return null
  return Math.max(0, allowed - Math.max(0, used))
}

export function hasClassCredit(allowed: number | null, used: number) {
  const remaining = creditsRemaining(allowed, used)
  return remaining === null || remaining > 0
}

/** La lista se cierra 1 hora antes del inicio. */
export function waitlistClosed(startsAt: Date, now = new Date()) {
  return startsAt.getTime() - now.getTime() <= WAITLIST_CLOSE_MINUTES * 60_000
}

export function noClassCreditMessage(input: {
  name: string
  gymName?: string
  className: string
  coach?: string
}) {
  const gym = input.gymName?.trim() ? ` en ${input.gymName.trim()}` : ''
  const coach = input.coach?.trim() ? ` con ${input.coach.trim()}` : ''
  return `Hola ${input.name}! Quedaste en lista de espera para ${input.className}${coach}${gym}, pero ya no tienes créditos de clase disponibles para confirmar tu lugar. Escríbenos para regularizar tu membresía.`
}
