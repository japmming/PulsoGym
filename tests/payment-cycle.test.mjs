import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyAllocation,
  isPaymentOverdue,
  remainingBalance,
  roundMoney,
} from '../lib/payment-cycle.ts'

test('los importes se redondean a dos decimales sin arrastrar flotantes', () => {
  assert.equal(roundMoney(10.005), 10.01)
  assert.equal(roundMoney(0.1 + 0.2), 0.3)
  assert.equal(roundMoney(19.999), 20)
})

test('el saldo nunca es negativo', () => {
  assert.equal(remainingBalance(120, 40), 80)
  assert.equal(remainingBalance(120, 120), 0)
  assert.equal(remainingBalance(120, 150), 0)
})

test('un abono parcial mantiene la deuda abierta', () => {
  const result = applyAllocation(120, 0, 50)
  assert.equal(result.amountPaid, 50)
  assert.equal(result.remaining, 70)
  assert.equal(result.settled, false)
})

test('el abono que cubre el total liquida el cobro', () => {
  const result = applyAllocation(120, 50, 70)
  assert.equal(result.amountPaid, 120)
  assert.equal(result.remaining, 0)
  assert.equal(result.settled, true)
})

test('un abono mayor al saldo se recorta al total', () => {
  const result = applyAllocation(120, 100, 90)
  assert.equal(result.amountPaid, 120)
  assert.equal(result.remaining, 0)
  assert.equal(result.settled, true)
})

test('los abonos se acumulan con dos decimales', () => {
  const first = applyAllocation(100, 0, 33.33)
  const second = applyAllocation(100, first.amountPaid, 33.33)
  const third = applyAllocation(100, second.amountPaid, 33.34)
  assert.equal(third.amountPaid, 100)
  assert.equal(third.settled, true)
})

test('sólo los pendientes con fecha pasada pasan a vencidos', () => {
  assert.equal(isPaymentOverdue('pending', '2026-12-01', '2026-12-02'), true)
  assert.equal(isPaymentOverdue('pending', '2026-12-02', '2026-12-02'), false)
  assert.equal(isPaymentOverdue('paid', '2026-12-01', '2026-12-02'), false)
  assert.equal(isPaymentOverdue('pending', null, '2026-12-02'), false)
})
