import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BILLING_GRACE_DAYS,
  BILLING_TRIAL_DAYS,
  BILLING_WARNING_DAYS,
  DEFAULT_SAAS_PLAN_ID,
  SAAS_PLANS,
  billingDaysLeft,
  billingGate,
  billingInvoiceStatusLabel,
  billingStatusLabel,
  effectiveBillingStatus,
  formatPlanPrice,
  getSaasPlan,
  isSaasPlanId,
  manualConfirmationAllowed,
  usagePercent,
} from '../lib/billing.ts'

const now = new Date('2026-12-04T15:00:00.000Z')

test('el catálogo tiene planes únicos y un plan por defecto válido', () => {
  const ids = SAAS_PLANS.map(plan => plan.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(isSaasPlanId(DEFAULT_SAAS_PLAN_ID))
  assert.equal(getSaasPlan('no-existe').id, DEFAULT_SAAS_PLAN_ID)
  assert.ok(SAAS_PLANS.every(plan => plan.price > 0 && plan.limits.members > 0 && plan.limits.staff > 0))
  assert.equal(BILLING_TRIAL_DAYS, 14)
})

test('una prueba vencida pasa a pago pendiente sin modificar una cancelación', () => {
  assert.equal(effectiveBillingStatus({
    status: 'trialing',
    trialEndsAt: '2026-12-05T15:00:00.000Z',
    currentPeriodEnd: null,
  }, now), 'trialing')

  assert.equal(effectiveBillingStatus({
    status: 'trialing',
    trialEndsAt: '2026-12-04T15:00:00.000Z',
    currentPeriodEnd: null,
  }, now), 'past_due')

  assert.equal(effectiveBillingStatus({
    status: 'canceled',
    trialEndsAt: '2026-12-04T15:00:00.000Z',
    currentPeriodEnd: null,
  }, now), 'canceled')
})

test('un período pagado vencido también requiere pago', () => {
  assert.equal(effectiveBillingStatus({
    status: 'active',
    trialEndsAt: null,
    currentPeriodEnd: '2026-12-05T15:00:00.000Z',
  }, now), 'active')

  assert.equal(effectiveBillingStatus({
    status: 'active',
    trialEndsAt: null,
    currentPeriodEnd: '2026-12-03T15:00:00.000Z',
  }, now), 'past_due')
})

test('los días restantes nunca son negativos', () => {
  const subscription = {
    planId: 'impulso',
    status: 'trialing',
    trialEndsAt: '2026-12-11T15:00:00.000Z',
    currentPeriodStart: null,
    currentPeriodEnd: null,
  }
  assert.equal(billingDaysLeft(subscription, 'trialing', now), 7)
  subscription.trialEndsAt = '2026-12-01T15:00:00.000Z'
  assert.equal(billingDaysLeft(subscription, 'trialing', now), 0)
})

test('el consumo se acota entre cero y cien por ciento', () => {
  assert.equal(usagePercent(0, 100), 0)
  assert.equal(usagePercent(50, 100), 50)
  assert.equal(usagePercent(180, 100), 100)
  assert.equal(usagePercent(4, 0), 100)
})

test('las etiquetas y precios se muestran en español', () => {
  assert.equal(billingStatusLabel('trialing'), 'Prueba gratuita')
  assert.equal(billingStatusLabel('active'), 'Activa')
  assert.equal(billingStatusLabel('past_due'), 'Pago pendiente')
  assert.equal(billingStatusLabel('canceled'), 'Cancelada')
  assert.equal(billingInvoiceStatusLabel('pending'), 'Pendiente')
  assert.equal(billingInvoiceStatusLabel('paid'), 'Pagada')
  assert.equal(billingInvoiceStatusLabel('void'), 'Anulada')
  assert.equal(billingInvoiceStatusLabel('refunded'), 'Reembolsada')
  assert.match(formatPlanPrice(149, 'PEN'), /149/)
})

test('la puerta de facturación avisa antes de que termine la prueba o el plan', () => {
  assert.equal(billingGate({
    status: 'trialing',
    deadline: '2026-12-11T15:00:00.000Z',
    dueDate: null,
  }, now).level, 'ok')

  const trialWarning = billingGate({
    status: 'trialing',
    deadline: '2026-12-06T15:00:00.000Z',
    dueDate: null,
  }, now)
  assert.equal(trialWarning.level, 'warning')
  assert.equal(trialWarning.daysLeft, 2)
  assert.match(trialWarning.message, /prueba/)

  assert.equal(billingGate({
    status: 'active',
    deadline: '2026-12-20T15:00:00.000Z',
    dueDate: null,
  }, now).level, 'ok')

  const activeWarning = billingGate({
    status: 'active',
    deadline: '2026-12-06T15:00:00.000Z',
    dueDate: null,
  }, now)
  assert.equal(activeWarning.level, 'warning')
  assert.match(activeWarning.message, /renueva|Renueva|termina/)
})

test('la gracia se cuenta por días calendario y luego restringe el crecimiento', () => {
  const dueToday = billingGate({
    status: 'past_due',
    deadline: null,
    dueDate: '2026-12-04',
  }, now)
  assert.equal(dueToday.level, 'grace')
  assert.equal(dueToday.daysLeft, BILLING_GRACE_DAYS)
  assert.match(dueToday.message, /gracia/)

  const nearEnd = billingGate({
    status: 'past_due',
    deadline: null,
    dueDate: '2026-11-30',
  }, now)
  assert.equal(nearEnd.level, 'grace')
  assert.equal(nearEnd.daysLeft, 1)

  const expired = billingGate({
    status: 'past_due',
    deadline: null,
    dueDate: '2026-11-29',
  }, now)
  assert.equal(expired.level, 'restricted')
  assert.equal(expired.daysLeft, 0)
  assert.match(expired.message, /exportar/i)
})

test('una suscripción cancelada queda restringida y puede reactivarse', () => {
  const gate = billingGate({ status: 'canceled', deadline: null, dueDate: null }, now)
  assert.equal(gate.level, 'restricted')
  assert.match(gate.title, /cancelada/i)
  assert.ok(BILLING_WARNING_DAYS < BILLING_GRACE_DAYS)
})

test('la confirmación manual sólo se permite al equipo autorizado', () => {
  assert.equal(manualConfirmationAllowed('dueno@gimnasio.pe', {}), true)
  assert.equal(manualConfirmationAllowed('dueno@gimnasio.pe', {
    MERCADOPAGO_ACCESS_TOKEN: 'token',
  }), false)
  assert.equal(manualConfirmationAllowed('dueno@gimnasio.pe', {
    CULQI_SECRET_KEY: 'sk_test_123',
  }), true)
  assert.equal(manualConfirmationAllowed('dueno@gimnasio.pe', {
    CULQI_SECRET_KEY: 'sk_test_123',
    CULQI_PUBLIC_KEY: 'pk_test_123',
  }), false)
  assert.equal(manualConfirmationAllowed('ops@pulso.pe', {
    CULQI_SECRET_KEY: 'sk_test_123',
    CULQI_PUBLIC_KEY: 'pk_test_123',
    PLATFORM_ADMIN_EMAILS: 'ops@pulso.pe',
  }), true)
  assert.equal(manualConfirmationAllowed('ops@pulso.pe', {
    MERCADOPAGO_ACCESS_TOKEN: 'token',
    PLATFORM_ADMIN_EMAILS: 'ops@pulso.pe, soporte@pulso.pe',
  }), true)
  assert.equal(manualConfirmationAllowed('dueno@gimnasio.pe', {
    MERCADOPAGO_ACCESS_TOKEN: 'token',
    PLATFORM_ADMIN_EMAILS: 'ops@pulso.pe',
  }), false)
  assert.equal(manualConfirmationAllowed('dueno@gimnasio.pe', {
    MERCADOPAGO_ACCESS_TOKEN: 'token',
    BILLING_ALLOW_MANUAL_CONFIRMATION: 'true',
  }), true)
})
