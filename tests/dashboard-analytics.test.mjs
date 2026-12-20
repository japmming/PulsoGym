import test from 'node:test'
import assert from 'node:assert/strict'
import { dateInTimezone, monthInTimezone, offsetIsoDate, percentageChange } from '../lib/dashboard-analytics.ts'

test('date windows cross month and leap-year boundaries safely', () => {
  assert.equal(offsetIsoDate('2024-03-01', -1), '2024-02-29')
  assert.equal(offsetIsoDate('2026-01-01', -1), '2025-12-31')
  assert.equal(offsetIsoDate('2026-12-28', 7), '2027-01-04')
})

test('month and day labels follow the configured timezone', () => {
  const instant = new Date('2026-11-01T02:00:00.000Z')
  assert.equal(dateInTimezone(instant, 'America/Lima'), '2026-10-31')
  assert.equal(monthInTimezone(instant, 'America/Lima'), '2026-10')
})

test('percentage comparison handles growth, decline and an empty baseline', () => {
  assert.equal(percentageChange(125, 100), 25)
  assert.equal(percentageChange(75, 100), -25)
  assert.equal(percentageChange(5, 0), 100)
  assert.equal(percentageChange(0, 0), 0)
})
