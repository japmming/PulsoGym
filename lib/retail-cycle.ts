/**
 * Reglas puras de inventario y venta de productos.
 *
 * Los importes se redondean a dos decimales y las cantidades son enteras. No
 * hay acceso a base de datos para poder probar el cálculo de una venta, el
 * estado del stock y el valor del inventario de forma aislada.
 */

/** Misma regla de redondeo monetario que usa la caja diaria. */
function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export const MAX_QUANTITY = 999

export type ProductStockState = 'out' | 'low' | 'ok'

/** Convierte una cantidad en un entero positivo acotado, o null si no sirve. */
export function parseQuantity(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) return null
  if (numeric < 1 || numeric > MAX_QUANTITY) return null
  return numeric
}

/** Precio de una línea según cantidad y precio unitario ya validados. */
export function lineTotal(unitPrice: number, quantity: number): number {
  const qty = parseQuantity(quantity)
  if (qty === null) return 0
  return roundMoney(Math.max(0, unitPrice) * qty)
}

/** Total, costo y utilidad de un conjunto de líneas de venta. */
export function saleTotals(lines: { unitPrice: number; unitCost: number; quantity: number }[]): {
  total: number
  costTotal: number
  profit: number
  units: number
  lines: number
} {
  let total = 0
  let costTotal = 0
  let units = 0
  let count = 0

  for (const line of lines) {
    const quantity = parseQuantity(line.quantity)
    if (quantity === null) continue
    total = roundMoney(total + Math.max(0, line.unitPrice) * quantity)
    costTotal = roundMoney(costTotal + Math.max(0, line.unitCost) * quantity)
    units += quantity
    count += 1
  }

  return {
    total,
    costTotal,
    profit: roundMoney(total - costTotal),
    units,
    lines: count,
  }
}

/** Stock que queda tras vender; nunca negativo. */
export function remainingStock(stock: number, quantity: number): number {
  const safeStock = Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : 0
  const safeQuantity = parseQuantity(quantity) ?? 0
  return Math.max(0, safeStock - safeQuantity)
}

/** Indica si hay existencias suficientes para vender la cantidad pedida. */
export function canFulfill(stock: number, quantity: number): boolean {
  const safeStock = Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : 0
  const safeQuantity = parseQuantity(quantity) ?? 0
  return safeQuantity > 0 && safeStock >= safeQuantity
}

/** Clasifica el stock para avisos de reposición en la interfaz. */
export function stockState(stock: number, minStock: number): ProductStockState {
  const safeStock = Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : 0
  const safeMin = Number.isFinite(minStock) ? Math.max(0, Math.floor(minStock)) : 0
  if (safeStock <= 0) return 'out'
  if (safeStock <= safeMin) return 'low'
  return 'ok'
}

/** Valor del inventario al costo, útil para el resumen del catálogo. */
export function inventoryValue(items: { stock: number; cost: number }[]): number {
  return roundMoney(items.reduce(
    (total, item) => total + Math.max(0, item.stock) * Math.max(0, item.cost),
    0,
  ))
}

/** Margen unitario expresado como porcentaje del precio. */
export function profitMargin(price: number, cost: number): number {
  const safePrice = Math.max(0, price)
  if (safePrice <= 0) return 0
  return Math.round((Math.max(0, safePrice - Math.max(0, cost)) / safePrice) * 1000) / 10
}
