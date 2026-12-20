import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidIsoDate, membershipEndDate, paymentAmountInCents } from '../lib/operation-validation.ts'

test('payment amounts reject invalid, oversized and fractional-cent values', () => {
  assert.equal(paymentAmountInCents(129.5), 12950)
  assert.equal(paymentAmountInCents(0.01), 1)
  assert.equal(paymentAmountInCents(0), null)
  assert.equal(paymentAmountInCents(-1), null)
  assert.equal(paymentAmountInCents(1_000_000.01), null)
  assert.equal(paymentAmountInCents(12.345), null)
  assert.equal(paymentAmountInCents(Number.NaN), null)
})

test('date validation rejects malformed and impossible calendar dates', () => {
  assert.equal(isValidIsoDate('2024-02-29'), true)
  assert.equal(isValidIsoDate('2026-02-29'), false)
  assert.equal(isValidIsoDate('2026-13-01'), false)
  assert.equal(isValidIsoDate('2026-1-01'), false)
})

test('membership end dates include the start day and handle leap years', () => {
  assert.equal(membershipEndDate('2024-02-29', 1), '2024-02-29')
  assert.equal(membershipEndDate('2024-02-29', 30), '2024-03-29')
  assert.throws(() => membershipEndDate('2026-02-29', 30), /Invalid membership dates/)
  assert.throws(() => membershipEndDate('2026-01-01', 0), /Invalid membership dates/)
})
