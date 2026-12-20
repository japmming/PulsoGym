import test from 'node:test'
import assert from 'node:assert/strict'
import {
  culqiEventId,
  culqiPlanShortName,
  culqiRecurringChargeEventId,
  culqiSubscriptionEventId,
  culqiSubscriptionStatusLabel,
  extractCulqiChargeId,
  extractCulqiRecurringIds,
  extractCulqiSubscriptionId,
  isCulqiCardId,
  isCulqiCardTokenId,
  isCulqiChargeId,
  isCulqiCustomerId,
  isCulqiPlanId,
  isCulqiSubscriptionId,
  isCulqiTokenId,
  mapCulqiChargeOutcome,
  mapCulqiSubscriptionStatus,
  normalizeCulqiCard,
  normalizeCulqiCharge,
  normalizeCulqiSubscription,
  sanitizeCulqiHolderName,
  sanitizeCulqiPhone,
  toProviderPayment,
  verifyCulqiWebhookAuth,
} from '../lib/payments/culqi.ts'

const invoiceId = '11111111-2222-3333-4444-555555555555'

function charge(overrides = {}) {
  return {
    object: 'charge',
    id: 'chr_test_kEazTaQBDtzNdwFr',
    amount: 34900,
    amount_refunded: 0,
    currency_code: 'PEN',
    email: 'dueno@gimnasio.pe',
    description: 'Pulso · Plan Impulso · PUL-ABC123',
    paid: true,
    dispute: false,
    source: { object: 'token', type: 'card', iin: { card_brand: 'Visa' } },
    outcome: { type: 'succesfull_request', code: 'succesfull_charge', decline_code: '' },
    metadata: { invoice_id: invoiceId, invoice_reference: 'PUL-ABC123' },
    ...overrides,
  }
}

test('el cargo de Culqi se normaliza en céntimos y con su factura', () => {
  const normalized = normalizeCulqiCharge(charge())
  assert.ok(normalized)
  assert.equal(normalized.amountCents, 34900)
  assert.equal(normalized.refundedCents, 0)
  assert.equal(normalized.currency, 'PEN')
  assert.equal(normalized.paid, true)
  assert.equal(normalized.disputed, false)
  assert.equal(normalized.paymentMethod, 'card')
  assert.equal(normalized.metadata.invoice_id, invoiceId)

  const payment = toProviderPayment(normalized)
  assert.equal(payment.id, 'chr_test_kEazTaQBDtzNdwFr')
  assert.equal(payment.status, 'paid')
  assert.equal(payment.amount, 349)
  assert.equal(payment.currency, 'PEN')
  assert.equal(payment.externalReference, invoiceId)

  assert.equal(normalizeCulqiCharge(null), null)
  assert.equal(normalizeCulqiCharge({}), null)

  const yape = normalizeCulqiCharge(charge({
    source: { object: 'token', id: 'ype_live_0CjjdWhFpEAZlxlz', type: 'card' },
  }))
  assert.equal(yape.paymentMethod, 'yape')
})

test('los estados de Culqi se traducen a resultados internos', () => {
  assert.equal(mapCulqiChargeOutcome(normalizeCulqiCharge(charge())), 'paid')

  assert.equal(mapCulqiChargeOutcome(normalizeCulqiCharge(charge({
    amount_refunded: 34900,
  }))), 'refunded')

  assert.equal(mapCulqiChargeOutcome(normalizeCulqiCharge(charge({
    dispute: true,
  }))), 'refunded')

  assert.equal(mapCulqiChargeOutcome(normalizeCulqiCharge(charge({
    paid: false,
    outcome: { type: 'declined_request', code: 'declined_charge', decline_code: 'insufficient_funds' },
  }))), 'failed')

  assert.equal(mapCulqiChargeOutcome(normalizeCulqiCharge(charge({
    paid: false,
    outcome: { type: 'in_process', code: '', decline_code: '' },
  }))), 'pending')
})

test('un reembolso parcial no anula la factura pagada', () => {
  const payment = toProviderPayment(normalizeCulqiCharge(charge({ amount_refunded: 1000 })))
  assert.equal(payment.status, 'paid')
  assert.equal(payment.amount, 349)
})

test('el webhook admite Basic Auth y rechaza credenciales distintas', () => {
  const header = `Basic ${Buffer.from('pulso:secreto-super-largo').toString('base64')}`
  assert.equal(verifyCulqiWebhookAuth({
    header,
    user: 'pulso',
    password: 'secreto-super-largo',
  }), true)

  assert.equal(verifyCulqiWebhookAuth({
    header,
    user: 'pulso',
    password: 'otro-secreto',
  }), false)

  assert.equal(verifyCulqiWebhookAuth({
    header: `Bearer ${header}`,
    user: 'pulso',
    password: 'secreto-super-largo',
  }), false)

  assert.equal(verifyCulqiWebhookAuth({
    header: null,
    user: 'pulso',
    password: 'secreto-super-largo',
  }), false)
})

test('se distinguen los identificadores de cargo y de token de Culqi', () => {
  assert.equal(isCulqiChargeId('chr_test_kEazTaQBDtzNdwFr'), true)
  assert.equal(isCulqiChargeId('chr_live_HuVDSH10IoLKtYMa'), true)
  assert.equal(isCulqiChargeId('chr_test_'), false)
  assert.equal(isCulqiChargeId('ord_test_kEazTaQBDtzNdwFr'), false)

  assert.equal(isCulqiTokenId('tkn_test_RvtfMbLatXRJrJQo'), true)
  assert.equal(isCulqiTokenId('ype_live_0CjjdWhFpEAZlxlz'), true)
  assert.equal(isCulqiTokenId('chr_test_RvtfMbLatXRJrJQo'), false)
  assert.equal(isCulqiTokenId('tkn_test_'), false)
})

test('el webhook encuentra el cargo en los formatos de Culqi', () => {
  const chargeId = 'chr_test_kEazTaQBDtzNdwFr'

  // Cargo plano dentro de data.
  assert.equal(extractCulqiChargeId('charge.creation.succeeded', {
    object: 'charge',
    id: chargeId,
  }), chargeId)

  // Cargo envuelto en data.object.
  assert.equal(extractCulqiChargeId('charge.creation.succeeded', {
    object: { object: 'charge', id: chargeId },
  }), chargeId)

  // Devolución con charge_id directo.
  assert.equal(extractCulqiChargeId('refund.creation.succeeded', {
    object: 'refund',
    id: 'ref_test_0001',
    charge_id: chargeId,
  }), chargeId)

  // Devolución envuelta.
  assert.equal(extractCulqiChargeId('refund.update.succeeded', {
    object: { object: 'refund', id: 'ref_test_0001', charge_id: chargeId },
  }), chargeId)

  // Sin datos suficientes no se inventa un cargo.
  assert.equal(extractCulqiChargeId('refund.creation.succeeded', { object: 'refund' }), null)
  assert.equal(extractCulqiChargeId('charge.creation.succeeded', null), null)

  assert.equal(culqiEventId(chargeId, 'paid'), `charge:${chargeId}:paid`)
  assert.notEqual(culqiEventId(chargeId, 'paid'), culqiEventId(chargeId, 'refunded'))
})

/* --- Suscripciones recurrentes ------------------------------------------- */

const subscriptionId = 'sxn_test_4MnPqRsTuVwXyZ12'
const customerId = 'cus_test_9AbCdEfGhIjKlM34'
const cardId = 'crd_test_7NoPqRsTuVwXyZ56'
const planId = 'pln_test_2GhIjKlMnOpQrS78'
const recurringChargeId = 'chr_test_5XyZaBcDeFgHiJ90'

function subscription(overrides = {}) {
  return {
    object: 'subscription',
    id: subscriptionId,
    status: 3,
    customer_id: customerId,
    plan: {
      plan_id: planId,
      name: 'Pulso Impulso mensual',
      amount: 34900,
      currency: 'PEN',
      interval_unit_time: 3,
    },
    active_card: cardId,
    next_billing_date: 1767225600000,
    metadata: { product: 'pulso-saas', gym_id: 'gym-1', local_plan_id: 'impulso' },
    periods: [{
      period: 1,
      status: 1,
      charges: [{
        charge_id: recurringChargeId,
        card_id: cardId,
        card_brand: 'Visa',
        card_number: '4111111111111111',
        charger_status: 1,
        charge_day: 1767225600000,
        amount: 34900,
        currency: 'PEN',
      }],
    }],
    ...overrides,
  }
}

test('las suscripciones recurrentes se normalizan con tarjeta y próximo cobro', () => {
  const normalized = normalizeCulqiSubscription(subscription())
  assert.ok(normalized)
  assert.equal(normalized.id, subscriptionId)
  assert.equal(normalized.statusCode, 3)
  assert.equal(normalized.status, 'active')
  assert.equal(normalized.customerId, customerId)
  assert.equal(normalized.planId, planId)
  assert.equal(normalized.cardId, cardId)
  assert.equal(normalized.cardBrand, 'Visa')
  assert.equal(normalized.cardLast4, '1111')
  assert.equal(normalized.amountCents, 34900)
  assert.equal(normalized.currency, 'PEN')
  assert.equal(normalized.nextBillingDate?.toISOString(), new Date(1767225600000).toISOString())
  assert.equal(normalized.lastCharge?.id, recurringChargeId)
  assert.equal(normalized.lastCharge?.paid, true)
  assert.equal(normalized.lastCharge?.amountCents, 34900)
  assert.equal(normalized.metadata.gym_id, 'gym-1')

  assert.equal(normalizeCulqiSubscription(null), null)
  assert.equal(normalizeCulqiSubscription({ status: 3 }), null)
})

test('los estados de suscripción de Culqi se traducen a etiquetas claras', () => {
  assert.equal(mapCulqiSubscriptionStatus(1), 'created')
  assert.equal(mapCulqiSubscriptionStatus(2), 'trialing')
  assert.equal(mapCulqiSubscriptionStatus(3), 'active')
  assert.equal(mapCulqiSubscriptionStatus(4), 'canceled')
  assert.equal(mapCulqiSubscriptionStatus(5), 'queued')
  assert.equal(mapCulqiSubscriptionStatus(6), 'finished')
  assert.equal(mapCulqiSubscriptionStatus(99), 'unknown')

  assert.equal(culqiSubscriptionStatusLabel('active'), 'Activa')
  assert.equal(culqiSubscriptionStatusLabel('canceled'), 'Cancelada')
  assert.equal(culqiSubscriptionStatusLabel(null), 'Sin estado')
})

test('la tarjeta guardada conserva marca, últimos 4 y cliente', () => {
  const card = normalizeCulqiCard({
    id: cardId,
    customer_id: customerId,
    active: true,
    source: { last_four: '4242', iin: { card_brand: 'Mastercard' } },
  })
  assert.ok(card)
  assert.equal(card.id, cardId)
  assert.equal(card.customerId, customerId)
  assert.equal(card.brand, 'Mastercard')
  assert.equal(card.last4, '4242')
  assert.equal(card.active, true)

  assert.equal(normalizeCulqiCard({ customer_id: customerId }), null)
  assert.equal(normalizeCulqiCard(null), null)
})

test('sólo los tokens de tarjeta sirven para el cobro automático', () => {
  assert.equal(isCulqiCardTokenId('tkn_test_RvtfMbLatXRJrJQo'), true)
  assert.equal(isCulqiCardTokenId('ype_live_0CjjdWhFpEAZlxlz'), false)
  assert.equal(isCulqiCardTokenId('chr_test_RvtfMbLatXRJrJQo'), false)

  assert.equal(isCulqiCustomerId(customerId), true)
  assert.equal(isCulqiCardId(cardId), true)
  assert.equal(isCulqiPlanId(planId), true)
  assert.equal(isCulqiSubscriptionId(subscriptionId), true)
  assert.equal(isCulqiSubscriptionId('sub_test_4MnPqRsTuVwXyZ12'), false)
})

test('el webhook identifica la suscripción y el cargo del período', () => {
  assert.equal(extractCulqiSubscriptionId('subscription.creation.succeeded', {
    object: 'subscription',
    id: subscriptionId,
  }), subscriptionId)

  assert.equal(extractCulqiSubscriptionId('subscription.charge.succeeded', {
    object: 'subscription.charge',
    subscription_id: subscriptionId,
    charge_id: recurringChargeId,
  }), subscriptionId)

  // Si el evento trae la suscripción completa, se toma su ID.
  assert.equal(extractCulqiSubscriptionId('subscription.trial.end', subscription()), subscriptionId)

  const ids = extractCulqiRecurringIds('subscription.charge.succeeded', subscription())
  assert.equal(ids.subscriptionId, subscriptionId)
  assert.equal(ids.chargeId, recurringChargeId)

  // Sin identificadores no se inventa una suscripción.
  assert.equal(extractCulqiSubscriptionId('subscription.charge.succeeded', { object: 'charge' }), null)
  assert.equal(extractCulqiSubscriptionId('subscription.charge.succeeded', null), null)
})

test('los eventos recurrentes no chocan con los cargos del checkout', () => {
  assert.equal(culqiRecurringChargeEventId(recurringChargeId, 'paid'), `subscription-charge:${recurringChargeId}:paid`)
  assert.notEqual(
    culqiRecurringChargeEventId(recurringChargeId, 'paid'),
    culqiEventId(recurringChargeId, 'paid'),
  )
  assert.equal(
    culqiSubscriptionEventId(subscriptionId, 'subscription.cancel.succeeded'),
    `subscription:${subscriptionId}:subscription.cancel.succeeded`,
  )
})

test('los datos del titular se adaptan a las reglas de Culqi', () => {
  assert.equal(sanitizeCulqiHolderName('  José   Pérez  '), 'Jose Perez')
  assert.equal(sanitizeCulqiHolderName('María-José 2'), 'Maria Jose')
  assert.equal(sanitizeCulqiPhone('+51 999 888 777'), '51999888777')
  assert.equal(culqiPlanShortName('impulso', 34900), 'pulso-impulso-34900')
})
