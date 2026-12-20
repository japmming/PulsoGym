import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canFulfill,
  inventoryValue,
  lineTotal,
  parseQuantity,
  profitMargin,
  remainingStock,
  saleTotals,
  stockState,
} from '../lib/retail-cycle.ts'

test('las cantidades sólo aceptan enteros positivos acotados', () => {
  assert.equal(parseQuantity(1), 1)
  assert.equal(parseQuantity('3'), 3)
  assert.equal(parseQuantity(999), 999)
  assert.equal(parseQuantity(0), null)
  assert.equal(parseQuantity(-2), null)
  assert.equal(parseQuantity(2.5), null)
  assert.equal(parseQuantity(1000), null)
  assert.equal(parseQuantity('dos'), null)
})

test('el total de una venta suma líneas y calcula utilidad', () => {
  assert.equal(lineTotal(7.5, 3), 22.5)
  assert.equal(lineTotal(7.5, 0), 0)

  const totals = saleTotals([
    { unitPrice: 7.5, unitCost: 4, quantity: 3 },
    { unitPrice: 12.9, unitCost: 9.5, quantity: 1 },
    { unitPrice: 3, unitCost: 1, quantity: 0 },
  ])
  assert.equal(totals.total, 35.4)
  assert.equal(totals.costTotal, 21.5)
  assert.equal(totals.profit, 13.9)
  assert.equal(totals.units, 4)
  assert.equal(totals.lines, 2)
})

test('el stock se descuenta sin quedar negativo y valida existencias', () => {
  assert.equal(remainingStock(10, 3), 7)
  assert.equal(remainingStock(2, 5), 0)
  assert.equal(remainingStock(-4, 2), 0)
  assert.equal(canFulfill(10, 3), true)
  assert.equal(canFulfill(3, 3), true)
  assert.equal(canFulfill(2, 3), false)
  assert.equal(canFulfill(10, 0), false)
})

test('el estado de stock distingue agotado, bajo y disponible', () => {
  assert.equal(stockState(0, 3), 'out')
  assert.equal(stockState(2, 3), 'low')
  assert.equal(stockState(3, 3), 'low')
  assert.equal(stockState(4, 3), 'ok')
  assert.equal(stockState(1, 0), 'ok')
})

test('el valor del inventario y el margen se calculan sobre el costo', () => {
  assert.equal(inventoryValue([
    { stock: 10, cost: 4 },
    { stock: 5, cost: 9.5 },
    { stock: 0, cost: 20 },
  ]), 87.5)
  assert.equal(profitMargin(10, 4), 60)
  assert.equal(profitMargin(0, 4), 0)
  assert.equal(profitMargin(10, 12), 0)
})
