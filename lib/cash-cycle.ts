/**
 * Reglas puras de caja diaria y antigüedad de deuda.
 *
 * Igual que el resto de la cobranza, los importes se redondean a dos decimales
 * para que el arqueo no arrastre errores de punto flotante. No hay acceso a
 * base de datos para poder probar estas reglas de forma aislada.
 */

/** Redondea un importe monetario a dos decimales. */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/** Efectivo que debería haber en la caja al final del día. */
export function expectedCash(openingFloat: number, cashCollected: number, cashExpenses: number): number {
  return Math.max(0, roundMoney(Math.max(0, openingFloat) + Math.max(0, cashCollected) - Math.max(0, cashExpenses)))
}

/** Diferencia entre lo contado y lo esperado. Positiva = sobrante. */
export function cashDifference(countedCash: number, expected: number): number {
  return roundMoney(Math.max(0, countedCash) - Math.max(0, expected))
}

export type CashDifferenceState = 'balanced' | 'surplus' | 'shortage'

/** Clasifica la diferencia con una tolerancia de medio céntimo. */
export function cashDifferenceState(difference: number): CashDifferenceState {
  if (Math.abs(difference) < 0.005) return 'balanced'
  return difference > 0 ? 'surplus' : 'shortage'
}

export type AgingBucketKey = 'current' | '1-7' | '8-30' | '31+'

export const AGING_BUCKETS: { key: AgingBucketKey; label: string }[] = [
  { key: 'current', label: 'Por vencer' },
  { key: '1-7', label: '1–7 días' },
  { key: '8-30', label: '8–30 días' },
  { key: '31+', label: '31+ días' },
]

export type ReceivableItem = {
  amount: number
  amountPaid: number
  dueDate: string | null
}

export type ReceivableSummary = {
  total: number
  count: number
  overdueTotal: number
  overdueCount: number
  partialCount: number
  buckets: { key: AgingBucketKey; label: string; amount: number; count: number }[]
}

/** Días transcurridos desde el vencimiento. Negativo si aún no vence. */
export function daysPastDue(dueDate: string, today: string): number {
  return Math.round(
    (new Date(`${today}T12:00:00Z`).getTime() - new Date(`${dueDate}T12:00:00Z`).getTime()) / 86_400_000,
  )
}

/** Ubica una deuda en el tramo de antigüedad que le corresponde. */
export function dueBucket(dueDate: string | null, today: string): AgingBucketKey {
  if (!dueDate) return 'current'
  const days = daysPastDue(dueDate, today)
  if (days <= 0) return 'current'
  if (days <= 7) return '1-7'
  if (days <= 30) return '8-30'
  return '31+'
}

/** Resume el saldo pendiente por tramo de antigüedad. */
export function summarizeReceivables(items: ReceivableItem[], today: string): ReceivableSummary {
  const buckets = AGING_BUCKETS.map(bucket => ({ ...bucket, amount: 0, count: 0 }))
  const byKey = new Map(buckets.map(bucket => [bucket.key, bucket]))

  let total = 0
  let partialCount = 0

  for (const item of items) {
    const remaining = roundMoney(Math.max(0, item.amount - item.amountPaid))
    if (remaining <= 0) continue
    const bucket = byKey.get(dueBucket(item.dueDate, today))
    if (!bucket) continue
    bucket.amount = roundMoney(bucket.amount + remaining)
    bucket.count += 1
    total = roundMoney(total + remaining)
    if (item.amountPaid > 0) partialCount += 1
  }

  const overdueBuckets = buckets.filter(bucket => bucket.key !== 'current')
  return {
    total,
    count: buckets.reduce((count, bucket) => count + bucket.count, 0),
    overdueTotal: roundMoney(overdueBuckets.reduce((sum, bucket) => sum + bucket.amount, 0)),
    overdueCount: overdueBuckets.reduce((count, bucket) => count + bucket.count, 0),
    partialCount,
    buckets,
  }
}
