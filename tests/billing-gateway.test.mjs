import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  mapMercadoPagoStatus,
  normalizeMercadoPagoPayment,
  parseSignatureHeader,
  paymentEventId,
  verifyMercadoPagoSignature,
} from '../lib/payments/mercadopago.ts'

const secret = 'webhook-secret-de-prueba'
const timestamp = '1704908010'
const dataId = '123456789'
const requestId = 'request-abc'

function sign(id = dataId, ts = timestamp, key = secret) {
  const manifest = `id:${id};request-id:${requestId};ts:${ts};`
  return createHmac('sha256', key).update(manifest).digest('hex')
}

test('la firma del webhook se verifica con el manifiesto oficial', () => {
  const signature = `ts=${timestamp},v1=${sign()}`
  assert.deepEqual(parseSignatureHeader(signature), { ts: timestamp, v1: sign() })
  assert.equal(verifyMercadoPagoSignature({
    signature,
    requestId,
    dataId,
    secret,
    now: Number(timestamp) * 1000,
  }), true)

  assert.equal(verifyMercadoPagoSignature({
    signature,
    requestId,
    dataId,
    secret: 'otra-clave',
    now: Number(timestamp) * 1000,
  }), false)

  assert.equal(verifyMercadoPagoSignature({
    signature: `ts=${timestamp},v1=${sign(dataId, timestamp, 'otra-clave')}`,
    requestId,
    dataId,
    secret,
    now: Number(timestamp) * 1000,
  }), false)

  assert.equal(verifyMercadoPagoSignature({
    signature,
    requestId,
    dataId,
    secret,
    now: (Number(timestamp) + 3600) * 1000,
  }), false)

  assert.equal(verifyMercadoPagoSignature({
    signature: null,
    requestId,
    dataId,
    secret,
  }), false)
})

test('los estados de Mercado Pago se traducen a resultados internos', () => {
  assert.equal(mapMercadoPagoStatus('approved'), 'paid')
  assert.equal(mapMercadoPagoStatus('pending'), 'pending')
  assert.equal(mapMercadoPagoStatus('in_process'), 'pending')
  assert.equal(mapMercadoPagoStatus('authorized'), 'pending')
  assert.equal(mapMercadoPagoStatus('rejected'), 'failed')
  assert.equal(mapMercadoPagoStatus('cancelled'), 'failed')
  assert.equal(mapMercadoPagoStatus('refunded'), 'refunded')
  assert.equal(mapMercadoPagoStatus('charged_back'), 'refunded')
  assert.equal(mapMercadoPagoStatus('desconocido'), 'pending')
})

test('el identificador de evento distingue cambios de estado del mismo pago', () => {
  assert.equal(paymentEventId('payment', '987', 'pending'), 'payment:987:pending')
  assert.equal(paymentEventId('payment', '987', 'paid'), 'payment:987:paid')
  assert.notEqual(
    paymentEventId('payment', '987', 'pending'),
    paymentEventId('payment', '987', 'paid'),
  )
  assert.equal(paymentEventId('payment', '987'), 'payment:987')
})

test('el pago se normaliza antes de conciliar la factura', () => {
  const payment = normalizeMercadoPagoPayment({
    id: 987,
    status: 'approved',
    status_detail: 'accredited',
    external_reference: '11111111-2222-3333-4444-555555555555',
    transaction_amount: 149,
    currency_id: 'PEN',
    payment_method_id: 'yape',
    payer: { email: 'dueno@gimnasio.pe' },
  })
  assert.deepEqual(payment, {
    id: '987',
    status: 'approved',
    statusDetail: 'accredited',
    externalReference: '11111111-2222-3333-4444-555555555555',
    amount: 149,
    currency: 'PEN',
    paymentMethod: 'yape',
    payerEmail: 'dueno@gimnasio.pe',
  })

  assert.equal(normalizeMercadoPagoPayment(null), null)
  assert.equal(normalizeMercadoPagoPayment({}), null)
})
