import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PORTAL_ACTIVATION_MAX_ATTEMPTS,
  rateLimitAllows,
  rateLimitKey,
} from '../lib/rate-limit-core.ts'
import { MAX_WEBHOOK_BODY_BYTES, readLimitedJson, sanitizeNotification } from '../lib/webhook-request.ts'

test('el contador atómico permite hasta el máximo de intentos', () => {
  assert.equal(rateLimitAllows(null, PORTAL_ACTIVATION_MAX_ATTEMPTS), true)
  assert.equal(rateLimitAllows({ count: 1 }, 8), true)
  assert.equal(rateLimitAllows({ count: 8 }, 8), true)
  assert.equal(rateLimitAllows({ count: 9 }, 8), false)
})

test('las claves de rate limit se acotan y no admiten caracteres de control', () => {
  assert.equal(rateLimitKey('portal-activate', 'user_1'), 'portal-activate:user_1')
  const key = rateLimitKey('cash pin\n', 'x'.repeat(300))
  assert.equal(key.length <= 161, true)
  assert.equal(/[\r\n]/.test(key), false)
})

test('el saneamiento de notificaciones elimina PII y campos arbitrarios', () => {
  const clean = sanitizeNotification({
    id: '123',
    type: 'payment',
    action: 'payment.updated',
    payer_email: 'alguien@example.com',
    metadata: { card: '4111' },
    data: { id: 987, email: 'alguien@example.com' },
  })
  assert.deepEqual(clean, { id: '123', type: 'payment', action: 'payment.updated', data: { id: '987' } })
  assert.deepEqual(sanitizeNotification('texto'), {})
})

test('readLimitedJson rechaza cuerpos sin content-length que exceden el tope', async () => {
  const big = new Uint8Array(MAX_WEBHOOK_BODY_BYTES + 1).fill(32)
  const request = new Request('https://example.test/webhook', { method: 'POST', body: big })
  const result = await readLimitedJson(request)
  assert.equal(result.ok, false)
  assert.equal(result.ok ? 0 : result.status, 413)
})

test('readLimitedJson devuelve 400 para JSON inválido y 413 por content-length', async () => {
  const invalid = await readLimitedJson(new Request('https://example.test/webhook', { method: 'POST', body: '{' }))
  assert.equal(invalid.ok ? 0 : invalid.status, 400)

  const declared = new Request('https://example.test/webhook', {
    method: 'POST',
    body: '{}',
    headers: { 'content-length': String(MAX_WEBHOOK_BODY_BYTES + 10) },
  })
  const tooLarge = await readLimitedJson(declared)
  assert.equal(tooLarge.ok ? 0 : tooLarge.status, 413)

  const valid = await readLimitedJson(new Request('https://example.test/webhook', { method: 'POST', body: '{"id":1}' }))
  assert.deepEqual(valid, { ok: true, value: { id: 1 } })
})
