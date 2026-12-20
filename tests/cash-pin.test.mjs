import assert from 'node:assert/strict'
import test from 'node:test'
import { hashCashPin, isValidCashPin, verifyCashPin } from '../lib/cash-pin.ts'

test('acepta sólo PIN numéricos de 4 a 8 dígitos', () => {
  assert.equal(isValidCashPin('4821'), true)
  assert.equal(isValidCashPin('12345678'), true)
  assert.equal(isValidCashPin('123'), false)
  assert.equal(isValidCashPin('123456789'), false)
  assert.equal(isValidCashPin('abcd'), false)
})

test('verifica el PIN hasheado y rechaza uno distinto', async () => {
  const hash = await hashCashPin('4821')
  assert.notEqual(hash, '4821')
  assert.equal(await verifyCashPin(hash, '4821'), true)
  assert.equal(await verifyCashPin(hash, '4822'), false)
})

test('un PIN sin hash configurado nunca es válido', async () => {
  assert.equal(await verifyCashPin(null, '4821'), false)
  assert.equal(await verifyCashPin('formato-invalido', '4821'), false)
})
