import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addDaysIso,
  dayAfterIso,
  extendMembershipEnd,
  laterIsoDate,
  pausedDayCount,
  renewalEndDate,
  renewalStartDate,
} from '../lib/membership-cycle.ts'

test('suma días cruzando fin de mes, año y bisiesto', () => {
  assert.equal(addDaysIso('2026-12-31', 1), '2027-01-01')
  assert.equal(addDaysIso('2026-02-28', 1), '2026-03-01')
  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29')
  assert.equal(addDaysIso('2026-01-01', -1), '2025-12-31')
})

test('dayAfterIso y laterIsoDate respetan el orden', () => {
  assert.equal(dayAfterIso('2026-03-31'), '2026-04-01')
  assert.equal(laterIsoDate('2026-05-01', '2026-04-29'), '2026-05-01')
  assert.equal(laterIsoDate('2026-04-01', '2026-05-01'), '2026-05-01')
})

test('una renovación anticipada empieza al día siguiente del vencimiento', () => {
  const today = '2026-12-20'
  assert.equal(renewalStartDate('2026-12-31', today, today), '2027-01-01')
  assert.equal(renewalStartDate('2026-12-31', today, '2026-12-20'), '2027-01-01')
})

test('una fecha de inicio posterior pedida a mano se respeta', () => {
  assert.equal(renewalStartDate('2026-12-31', '2026-12-20', '2027-01-10'), '2027-01-10')
})

test('una membresía vencida permite registrar el inicio elegido', () => {
  assert.equal(renewalStartDate('2026-12-01', '2026-12-20', '2026-12-18'), '2026-12-18')
})

test('sin membresía previa se usa la fecha pedida o el día actual', () => {
  assert.equal(renewalStartDate(null, '2026-12-20', '2027-01-05'), '2027-01-05')
  assert.equal(renewalStartDate(null, '2026-12-20', ''), '2026-12-20')
  assert.equal(renewalStartDate('fecha-invalida', '2026-12-20', ''), '2026-12-20')
})

test('el vencimiento incluye el día de inicio', () => {
  assert.equal(renewalEndDate('2026-12-01', 30), '2026-12-30')
  assert.equal(renewalEndDate('2026-12-01', 1), '2026-12-01')
})

test('los días congelados se cuentan y se devuelven al vencimiento', () => {
  assert.equal(pausedDayCount('2026-10-01', '2026-10-11'), 10)
  assert.equal(pausedDayCount(null, '2026-10-11'), 0)
  assert.equal(extendMembershipEnd('2026-11-30', 10), '2026-12-10')
  assert.equal(extendMembershipEnd('2026-11-30', 0), '2026-11-30')
})

test('rechaza fechas y duraciones inválidas', () => {
  assert.throws(() => addDaysIso('2026-13-01', 1))
  assert.throws(() => addDaysIso('2026-12-01', 1.5))
  assert.throws(() => renewalEndDate('2026-12-01', 0))
  assert.throws(() => renewalStartDate(null, '2026-02-30', '2026-03-01'))
})
