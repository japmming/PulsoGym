import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cashDifference,
  cashDifferenceState,
  dueBucket,
  expectedCash,
  roundMoney,
  summarizeReceivables,
} from '../lib/cash-cycle.ts'

test('el efectivo esperado suma la apertura, los cobros y resta los egresos', () => {
  assert.equal(expectedCash(100, 250.5, 30.25), 320.25)
  assert.equal(expectedCash(0, 80, 0), 80)
  assert.equal(expectedCash(50, 10, 90), 0)
})

test('la diferencia de caja distingue faltante, sobrante y cuadre', () => {
  assert.equal(cashDifference(300, 300), 0)
  assert.equal(cashDifference(310.75, 300), 10.75)
  assert.equal(cashDifference(280, 300), -20)
  assert.equal(cashDifferenceState(0), 'balanced')
  assert.equal(cashDifferenceState(0.01), 'surplus')
  assert.equal(cashDifferenceState(-0.01), 'shortage')
})

test('la antigüedad agrupa por vencer, 1–7, 8–30 y 31+ días', () => {
  const today = '2026-12-08'
  assert.equal(dueBucket(null, today), 'current')
  assert.equal(dueBucket('2026-12-08', today), 'current')
  assert.equal(dueBucket('2026-12-09', today), 'current')
  assert.equal(dueBucket('2026-12-07', today), '1-7')
  assert.equal(dueBucket('2026-12-01', today), '1-7')
  assert.equal(dueBucket('2026-11-30', today), '8-30')
  assert.equal(dueBucket('2026-11-08', today), '8-30')
  assert.equal(dueBucket('2026-11-07', today), '31+')
})

test('el resumen de deuda usa saldos y no importes originales', () => {
  const summary = summarizeReceivables([
    { amount: 120, amountPaid: 20, dueDate: '2026-12-20' },
    { amount: 80, amountPaid: 0, dueDate: '2026-12-05' },
    { amount: 50, amountPaid: 10, dueDate: '2026-11-01' },
    { amount: 30, amountPaid: 30, dueDate: '2026-11-01' },
  ], '2026-12-08')

  assert.equal(roundMoney(summary.total), 220)
  assert.equal(summary.count, 3)
  assert.equal(summary.partialCount, 2)
  assert.equal(summary.overdueTotal, 120)
  assert.equal(summary.overdueCount, 2)
  assert.deepEqual(
    summary.buckets.map(bucket => [bucket.key, bucket.amount, bucket.count]),
    [
      ['current', 100, 1],
      ['1-7', 80, 1],
      ['8-30', 0, 0],
      ['31+', 40, 1],
    ],
  )
})
