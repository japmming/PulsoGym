import assert from 'node:assert/strict'
import test from 'node:test'
import { creditsRemaining, hasClassCredit, noClassCreditMessage, waitlistClosed } from '../lib/class-credits.ts'

test('los créditos ilimitados nunca se agotan', () => {
  assert.equal(creditsRemaining(null, 50), null)
  assert.equal(hasClassCredit(null, 50), true)
})

test('el crédito se agota al consumir el total del plan', () => {
  assert.equal(creditsRemaining(4, 2), 2)
  assert.equal(hasClassCredit(4, 3), true)
  assert.equal(creditsRemaining(4, 4), 0)
  assert.equal(hasClassCredit(4, 4), false)
  assert.equal(creditsRemaining(4, 9), 0)
})

test('la lista se cierra exactamente 60 minutos antes', () => {
  const now = new Date('2026-06-10T09:00:00Z')
  assert.equal(waitlistClosed(new Date('2026-06-10T10:00:00Z'), now), true)
  assert.equal(waitlistClosed(new Date('2026-06-10T10:01:00Z'), now), false)
})

test('el aviso personalizado incluye socio, clase e instructor', () => {
  const message = noClassCreditMessage({ name: 'Juan', gymName: 'My GymPro', className: 'Pilates', coach: 'Ana' })
  assert.match(message, /Juan/)
  assert.match(message, /Pilates/)
  assert.match(message, /Ana/)
  assert.match(message, /My GymPro/)
})
