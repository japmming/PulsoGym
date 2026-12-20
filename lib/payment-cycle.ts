/**
 * Reglas puras de cobranza.
 *
 * Un pago puede recibirse en partes: el saldo se calcula siempre con dos
 * decimales para no arrastrar errores de punto flotante. Estas funciones no
 * tocan base de datos para poder probarse de forma aislada.
 */

/** Redondea un importe monetario a dos decimales. */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/** Saldo que falta cobrar de un movimiento. */
export function remainingBalance(amount: number, amountPaid: number): number {
  return Math.max(0, roundMoney(amount - amountPaid))
}

/**
 * Aplica un abono a un pago.
 *
 * El importe abonado nunca supera el total; si el saldo queda cubierto, el
 * movimiento se considera liquidado y deja de estar pendiente.
 */
export function applyAllocation(amount: number, amountPaid: number, allocation: number): {
  amountPaid: number
  remaining: number
  settled: boolean
} {
  const total = Math.max(0, roundMoney(amount))
  const current = Math.min(total, Math.max(0, roundMoney(amountPaid)))
  const next = Math.min(total, roundMoney(current + Math.max(0, roundMoney(allocation))))
  return {
    amountPaid: next,
    remaining: roundMoney(total - next),
    settled: next >= total,
  }
}

/** Un movimiento pendiente con fecha límite pasada debe pasar a vencido. */
export function isPaymentOverdue(status: string, dueDate: string | null, today: string): boolean {
  return status === 'pending' && Boolean(dueDate) && (dueDate as string) < today
}
