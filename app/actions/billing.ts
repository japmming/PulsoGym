'use server'

import { and, eq } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { desc } from 'drizzle-orm'
import { db } from '@/lib/db'
import { saasInvoices, saasSubscriptions } from '@/lib/db/schema'
import { requireGymContext } from '@/lib/gym-context'
import {
  getSaasPlan,
  isSaasPlanId,
  manualConfirmationAllowed,
  type BillingGate,
  type BillingInvoiceStatus,
  type BillingStatus,
  type SaasPlan,
} from '@/lib/billing'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery } from '@/lib/pagination'
import {
  createPendingInvoice,
  culqiSubscriptionState,
  getBillingState,
  markInvoiceAsPaid,
  recordProviderEvent,
  updateCulqiSubscriptionState,
  type BillingCounts,
} from '@/lib/billing-server'
import {
  MERCADOPAGO_PROVIDER,
  appBaseUrl,
  createMercadoPagoPreference,
  fetchMercadoPagoPayment,
  mapMercadoPagoStatus,
  mercadoPagoConfigured,
  paymentEventId,
} from '@/lib/payments/mercadopago'
import {
  CULQI_MAX_AMOUNT_CENTS,
  CULQI_MIN_AMOUNT_CENTS,
  CULQI_PROVIDER,
  cancelCulqiSubscription,
  createCulqiCard,
  createCulqiCustomer,
  createCulqiCharge,
  createCulqiSubscription,
  culqiConfigured,
  culqiEventId,
  culqiPublicKey,
  culqiSubscriptionStatusLabel,
  ensureCulqiRecurringPlan,
  isCulqiCardTokenId,
  isCulqiTokenId,
  mapCulqiChargeOutcome,
  sanitizeCulqiHolderName,
  toProviderPayment,
} from '@/lib/payments/culqi'

export type BillingInvoiceRecord = {
  id: string
  planId: string
  planName: string
  amount: number
  currency: string
  status: BillingInvoiceStatus
  periodStart: string
  periodEnd: string
  dueDate: string
  paidAt: string | null
  reference: string
  provider: string | null
  paymentMethod: string | null
  createdAt: string
}

export type CulqiAutoRenewState = {
  enabled: boolean
  status: string | null
  statusLabel: string
  cardBrand: string | null
  cardLast4: string | null
  nextChargeAt: string | null
  canceledAt: string | null
  canEnable: boolean
}

export type BillingOverview = {
  gymName: string
  gymAddress: string | null
  gymPhone: string | null
  plan: SaasPlan
  status: BillingStatus
  trialEndsAt: string | null
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  deadline: string | null
  daysLeft: number
  gate: BillingGate
  counts: BillingCounts
  invoices: BillingInvoiceRecord[]
  hasPendingInvoice: boolean
  gatewayEnabled: boolean
  gatewayProvider: 'culqi' | 'mercadopago' | null
  culqiPublicKey: string | null
  mercadopagoEnabled: boolean
  manualConfirmationEnabled: boolean
  autoRenew: CulqiAutoRenewState
}

async function requireBillingAdmin() {
  const access = await requireGymContext()
  if (access.role !== 'gym_admin') {
    throw new Error('Sólo un administrador del gimnasio puede gestionar la suscripción.')
  }
  return access
}

function revalidateBilling() {
  revalidatePath('/suscripcion')
  revalidatePath('/resumen')
  revalidatePath('/socios')
  revalidatePath('/equipo')
}

async function buildOverview(
  gymId: string,
  gym: { name: string; address: string | null; phone: string | null },
  email: string,
): Promise<BillingOverview> {
  const state = await getBillingState(gymId)
  const culqiEnabled = culqiConfigured()
  const mercadopagoEnabled = mercadoPagoConfigured()
  const subscription = state.subscription
  const autoRenewStatus = subscription.providerSubscriptionStatus
  const autoRenewEnabled = subscription.autoRenewEnabled
    && autoRenewStatus !== 'canceled'
    && autoRenewStatus !== 'finished'
  const planAmountCents = Math.round(state.plan.price * 100)
  const canEnableAutoRenew = culqiEnabled
    && !autoRenewEnabled
    && state.status === 'active'
    && state.plan.currency.trim().toUpperCase() === 'PEN'
    && planAmountCents >= CULQI_MIN_AMOUNT_CENTS
    && planAmountCents <= CULQI_MAX_AMOUNT_CENTS
  return {
    gymName: gym.name,
    gymAddress: gym.address,
    gymPhone: gym.phone,
    plan: state.plan,
    status: state.status,
    trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
    currentPeriodStart: subscription.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
    deadline: state.deadline,
    daysLeft: state.daysLeft,
    gate: state.gate,
    counts: state.counts,
    invoices: state.invoices.map(invoice => ({
      id: invoice.id,
      planId: invoice.planId,
      planName: invoice.planName,
      amount: invoice.amount,
      currency: invoice.currency.trim(),
      status: invoice.status,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      dueDate: invoice.dueDate,
      paidAt: invoice.paidAt?.toISOString() ?? null,
      reference: invoice.reference,
      provider: invoice.provider,
      paymentMethod: invoice.paymentMethod,
      createdAt: invoice.createdAt.toISOString(),
    })),
    hasPendingInvoice: state.hasPendingInvoice,
    gatewayEnabled: culqiEnabled || mercadopagoEnabled,
    gatewayProvider: culqiEnabled ? 'culqi' : mercadopagoEnabled ? 'mercadopago' : null,
    culqiPublicKey: culqiEnabled ? culqiPublicKey() : null,
    mercadopagoEnabled,
    manualConfirmationEnabled: manualConfirmationAllowed(email),
    autoRenew: {
      enabled: autoRenewEnabled,
      status: autoRenewStatus,
      statusLabel: culqiSubscriptionStatusLabel(autoRenewStatus),
      cardBrand: subscription.providerCardBrand,
      cardLast4: subscription.providerCardLast4,
      nextChargeAt: subscription.providerNextChargeAt?.toISOString() ?? null,
      canceledAt: subscription.providerCanceledAt?.toISOString() ?? null,
      canEnable: canEnableAutoRenew,
    },
  }
}

export async function getBillingOverview(): Promise<BillingOverview> {
  const access = await requireBillingAdmin()
  return buildOverview(access.gymId, access.gym, access.user.email)
}

export type BillingTableQuery = TableQuery
const BILLING_SORTS = ['createdAt', 'amount', 'status', 'dueDate'] as const

/** Listado paginado de facturas SaaS del gimnasio actual. */
export async function listBillingInvoices(query: BillingTableQuery = {}) {
  const access = await requireBillingAdmin()
  const parsed = normalizeTableQuery(query, BILLING_SORTS)
  const rows = await db.select().from(saasInvoices)
    .where(eq(saasInvoices.gymId, access.gymId))
    .orderBy(desc(saasInvoices.createdAt))
  const search = parsed.search.toLocaleLowerCase('es')
  const filtered = rows.filter(invoice => {
    if (!search) return true
    return `${invoice.reference} ${invoice.planName} ${invoice.status} ${invoice.provider ?? ''}`.toLocaleLowerCase('es').includes(search)
  })
  const sorted = [...filtered].sort(compareBy(invoice => {
    switch (parsed.sort) {
      case 'amount': return invoice.amount
      case 'status': return invoice.status
      case 'dueDate': return invoice.dueDate
      case 'createdAt':
      default: return invoice.createdAt.getTime()
    }
  }, parsed.direction))
  const page = sliceTable(sorted, parsed)
  return {
    ...page,
    items: page.items.map(invoice => ({
      id: invoice.id,
      planId: invoice.planId,
      planName: invoice.planName,
      amount: invoice.amount,
      currency: invoice.currency.trim(),
      status: invoice.status,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      dueDate: invoice.dueDate,
      paidAt: invoice.paidAt?.toISOString() ?? null,
      reference: invoice.reference,
      provider: invoice.provider,
      paymentMethod: invoice.paymentMethod,
      createdAt: invoice.createdAt.toISOString(),
    } satisfies BillingInvoiceRecord)),
  }
}

/**
 * Durante la prueba sólo se elige el plan que se cobrará al terminar. Con una
 * suscripción en curso se emite la factura del nuevo plan y se aplica al
 * confirmar el pago.
 */
export async function chooseBillingPlan(planId: string): Promise<BillingOverview> {
  const access = await requireBillingAdmin()
  if (!isSaasPlanId(planId)) throw new Error('El plan seleccionado no existe.')

  const state = await getBillingState(access.gymId)
  if (state.plan.id === planId) return buildOverview(access.gymId, access.gym, access.user.email)

  const subscription = state.subscription
  const providerActive = subscription.providerSubscriptionId
    ? subscription.providerSubscriptionStatus !== 'canceled'
      && subscription.providerSubscriptionStatus !== 'finished'
    : false
  if (subscription.autoRenewEnabled && providerActive) {
    throw new Error('Desactiva el cobro automático antes de cambiar de plan. Así evitamos un cargo con el monto anterior.')
  }

  if (state.status === 'trialing') {
    await db.update(saasSubscriptions)
      .set({ planId, updatedAt: new Date() })
      .where(eq(saasSubscriptions.gymId, access.gymId))
  } else {
    await db.update(saasInvoices).set({ status: 'void' })
      .where(and(eq(saasInvoices.gymId, access.gymId), eq(saasInvoices.status, 'pending')))
    await createPendingInvoice(access.gymId, getSaasPlan(planId))
  }

  revalidateBilling()
  return buildOverview(access.gymId, access.gym, access.user.email)
}

/** Genera la primera factura cuando el gimnasio decide activar el plan ya. */
export async function createBillingInvoice(): Promise<BillingOverview> {
  const access = await requireBillingAdmin()
  const state = await getBillingState(access.gymId)
  if (state.hasPendingInvoice) return buildOverview(access.gymId, access.gym, access.user.email)
  await createPendingInvoice(access.gymId, state.plan)
  revalidateBilling()
  return buildOverview(access.gymId, access.gym, access.user.email)
}

type PayableInvoice = {
  id: string
  reference: string
  planName: string
  amount: number
  currency: string
}

/**
 * Devuelve la factura que se cobrará. Si el gimnasio está en prueba y todavía
 * no emitió factura, la crea en ese momento. Nunca reutiliza una factura ajena.
 */
async function resolvePayableInvoice(gymId: string): Promise<PayableInvoice> {
  const state = await getBillingState(gymId)
  const pending = state.invoices.find(invoice => invoice.status === 'pending')
  if (pending) {
    return {
      id: pending.id,
      reference: pending.reference,
      planName: pending.planName,
      amount: pending.amount,
      currency: pending.currency.trim(),
    }
  }
  if (state.status !== 'trialing') {
    throw new Error('No hay una factura pendiente. Genera una factura antes de pagar en línea.')
  }
  const created = await createPendingInvoice(gymId, state.plan)
  return {
    id: created.id,
    reference: created.reference,
    planName: created.planName,
    amount: created.amount,
    currency: created.currency.trim(),
  }
}

/**
 * Crea una preferencia de Checkout Pro y devuelve la URL para redirigir al
 * gimnasio. El pago se confirma después por webhook, nunca desde el navegador.
 * Es el respaldo cuando Culqi no está configurado.
 */
export async function startBillingCheckout(): Promise<{ checkoutUrl: string }> {
  const access = await requireBillingAdmin()
  if (!mercadoPagoConfigured()) {
    throw new Error('El pago con Mercado Pago no está habilitado. Usa Culqi o la confirmación manual.')
  }

  const invoice = await resolvePayableInvoice(access.gymId)

  const preference = await createMercadoPagoPreference({
    invoiceId: invoice.id,
    reference: invoice.reference,
    planName: invoice.planName,
    amount: invoice.amount,
    currency: invoice.currency,
    gymName: access.gym.name,
    payerEmail: access.user.email,
    baseUrl: appBaseUrl(),
  })

  await db.update(saasInvoices).set({
    provider: MERCADOPAGO_PROVIDER,
    providerPreferenceId: preference.preferenceId,
    checkoutUrl: preference.checkoutUrl,
  }).where(and(eq(saasInvoices.id, invoice.id), eq(saasInvoices.gymId, access.gymId)))

  revalidateBilling()
  return { checkoutUrl: preference.checkoutUrl }
}

export type CulqiCheckoutSettings = {
  publicKey: string
  invoiceId: string
  reference: string
  planName: string
  gymName: string
  amountCents: number
  currency: string
  description: string
  email: string
  overview: BillingOverview
}

/**
 * Prepara el checkout embebido de Culqi. Sólo entrega la llave pública: el
 * token se genera en el navegador y el cargo se crea después en el servidor.
 */
export async function startCulqiCheckout(): Promise<CulqiCheckoutSettings> {
  const access = await requireBillingAdmin()
  const publicKey = culqiPublicKey()
  if (!culqiConfigured() || !publicKey) {
    throw new Error('El pago con Culqi todavía no está habilitado. Usa la confirmación manual o contacta a soporte.')
  }

  const invoice = await resolvePayableInvoice(access.gymId)
  if (invoice.currency !== 'PEN') {
    throw new Error('El pago con Culqi está disponible sólo en soles peruanos.')
  }
  revalidateBilling()

  return {
    publicKey,
    invoiceId: invoice.id,
    reference: invoice.reference,
    planName: invoice.planName,
    gymName: access.gym.name,
    amountCents: Math.round(invoice.amount * 100),
    currency: 'PEN',
    description: `Pulso · Plan ${invoice.planName} · ${access.gym.name}`.slice(0, 80),
    email: access.user.email,
    overview: await buildOverview(access.gymId, access.gym, access.user.email),
  }
}

export type CulqiChargeResult = {
  status: 'paid' | 'pending' | 'failed'
  message: string
  overview: BillingOverview
}

function culqiFailureMessage(charge: { declineCode: string; outcomeCode: string; outcomeType: string }) {
  const code = charge.declineCode || charge.outcomeCode
  return code
    ? `Culqi rechazó el pago (${code}). Prueba con otra tarjeta o medio de pago.`
    : 'Culqi rechazó el pago. Prueba con otra tarjeta o medio de pago.'
}

/**
 * Cobra con el token de un solo uso que devolvió el checkout de Culqi. La
 * factura se valida contra el gimnasio y el monto antes de llamar a la API, y
 * el evento se registra con la misma idempotencia que usa el webhook.
 */
export async function payBillingInvoiceWithCulqi(input: {
  invoiceId: string
  tokenId: string
}): Promise<CulqiChargeResult> {
  const access = await requireBillingAdmin()
  const overview = () => buildOverview(access.gymId, access.gym, access.user.email)

  if (!culqiConfigured()) {
    throw new Error('El pago con Culqi todavía no está habilitado.')
  }
  const invoiceId = typeof input?.invoiceId === 'string' ? input.invoiceId : ''
  const tokenId = typeof input?.tokenId === 'string' ? input.tokenId.trim() : ''
  if (!/^[\da-f-]{36}$/i.test(invoiceId)) throw new Error('Factura inválida.')
  if (!isCulqiTokenId(tokenId)) {
    throw new Error('El token de pago no es válido. Cierra el checkout y vuelve a intentarlo.')
  }

  const [invoice] = await db.select().from(saasInvoices)
    .where(and(eq(saasInvoices.id, invoiceId), eq(saasInvoices.gymId, access.gymId)))
    .limit(1)
  if (!invoice) throw new Error('La factura no pertenece a tu gimnasio.')
  if (invoice.status !== 'pending') throw new Error('Esta factura ya no está pendiente de pago.')
  if (invoice.currency.trim().toUpperCase() !== 'PEN') {
    throw new Error('El pago con Culqi está disponible sólo en soles peruanos.')
  }

  const [firstName, ...restName] = access.user.name.trim().split(/\s+/)
  const charge = await createCulqiCharge({
    invoiceId: invoice.id,
    reference: invoice.reference,
    planName: invoice.planName,
    gymName: access.gym.name,
    amount: invoice.amount,
    currency: invoice.currency,
    email: access.user.email,
    sourceId: tokenId,
    firstName: firstName || null,
    lastName: restName.join(' ') || null,
  }).catch(error => {
    if (error instanceof Error && error.message.startsWith('Culqi rechazó')) throw error
    // Un timeout puede ocurrir después de que Culqi sí cobró: el webhook
    // conciliará la factura. No invitamos a pagar de nuevo a ciegas.
    throw new Error('No pudimos confirmar el cobro con Culqi. Si el importe se debitó, la factura se conciliará automáticamente; revisa tu historial antes de reintentar o contacta a soporte.')
  })

  const outcome = mapCulqiChargeOutcome(charge)
  const payment = toProviderPayment(charge)
  const event = await recordProviderEvent({
    provider: CULQI_PROVIDER,
    eventId: culqiEventId(charge.id, outcome),
    eventType: 'payment',
    payload: {
      source: 'culqi_checkout',
      chargeId: charge.id,
      invoiceId: invoice.id,
      outcomeType: charge.outcomeType,
      outcomeCode: charge.outcomeCode,
      declineCode: charge.declineCode,
    },
    payment,
    outcome,
  })
  revalidateBilling()

  if (outcome === 'paid') {
    if (event.status === 'processed' || event.status === 'duplicate') {
      return {
        status: 'paid',
        message: 'Pago aprobado con Culqi. Tu suscripción quedó activa.',
        overview: await overview(),
      }
    }
    return {
      status: 'failed',
      message: `El cobro se realizó pero no pudimos aplicarlo a la factura. Contacta a soporte con el código ${charge.id}.`,
      overview: await overview(),
    }
  }

  if (outcome === 'refunded') {
    return {
      status: 'failed',
      message: 'Culqi registró una devolución o disputa sobre este cobro. Revisa el estado con soporte antes de reintentar.',
      overview: await overview(),
    }
  }

  if (outcome === 'pending') {
    return {
      status: 'pending',
      message: 'Culqi recibió el pago y lo está procesando. La factura se actualizará automáticamente cuando se confirme.',
      overview: await overview(),
    }
  }

  return {
    status: 'failed',
    message: culqiFailureMessage(charge),
    overview: await overview(),
  }
}

/**
 * Concilia el pago al volver del checkout cuando el webhook todavía no llegó.
 * La fuente de verdad sigue siendo la API del proveedor: se consulta el pago,
 * se valida que la factura pertenezca al gimnasio y se registra el mismo evento
 * idempotente que usa el webhook. Sin coincidencia, no se toca nada.
 */
export async function syncBillingPayment(paymentId: string): Promise<{
  matched: boolean
  overview: BillingOverview
}> {
  const access = await requireBillingAdmin()
  const overview = () => buildOverview(access.gymId, access.gym, access.user.email)
  if (!mercadoPagoConfigured() || typeof paymentId !== 'string' || !/^\d{1,32}$/.test(paymentId)) {
    return { matched: false, overview: await overview() }
  }

  try {
    const payment = await fetchMercadoPagoPayment(paymentId)
    const reference = payment.externalReference
    if (!reference || !/^[\da-f-]{36}$/i.test(reference)) {
      return { matched: false, overview: await overview() }
    }
    const [invoice] = await db.select({ id: saasInvoices.id }).from(saasInvoices)
      .where(and(eq(saasInvoices.id, reference), eq(saasInvoices.gymId, access.gymId)))
      .limit(1)
    if (!invoice) return { matched: false, overview: await overview() }

    const outcome = mapMercadoPagoStatus(payment.status)
    await recordProviderEvent({
      provider: MERCADOPAGO_PROVIDER,
      eventId: paymentEventId('payment', payment.id, outcome),
      eventType: 'payment',
      payload: { source: 'checkout_return', paymentId: payment.id },
      payment,
      outcome,
    })
    revalidateBilling()
    return { matched: true, overview: await overview() }
  } catch (error) {
    // Un fallo al conciliar no debe romper la página: el webhook reintentará.
    console.error(JSON.stringify({
      level: 'warn',
      event: 'billing.checkout_sync_failed',
      gymId: access.gymId,
      paymentId,
      message: error instanceof Error ? error.message : String(error),
    }))
    return { matched: false, overview: await overview() }
  }
}

/**
 * Sin pasarela conectada, el pago se confirma manualmente como respaldo
 * administrativo. Con pasarela activa sólo el equipo de Pulso puede hacerlo.
 */
export async function confirmBillingInvoice(invoiceId: string): Promise<BillingOverview> {
  const access = await requireBillingAdmin()
  if (!manualConfirmationAllowed(access.user.email)) {
    throw new Error('La confirmación manual está reservada al equipo de Pulso. Usa el pago en línea.')
  }
  if (typeof invoiceId !== 'string' || !/^[\da-f-]{36}$/i.test(invoiceId)) {
    throw new Error('Factura inválida.')
  }
  await markInvoiceAsPaid(access.gymId, invoiceId)
  revalidateBilling()
  return buildOverview(access.gymId, access.gym, access.user.email)
}

/**
 * Activa el cobro automático con la tarjeta tokenizada en el navegador.
 *
 * El primer mes se paga con el checkout único; la suscripción de Culqi se crea
 * sin cargo inicial y empieza a cobrar en el siguiente ciclo. La tarjeta queda
 * guardada en Culqi: el servidor sólo conserva referencias y los últimos 4
 * dígitos para mostrarlos en el panel.
 */
export async function enableCulqiAutoRenew(input: {
  tokenId: string
  tyc: boolean
  address?: string | null
  city?: string | null
  phone?: string | null
}): Promise<BillingOverview> {
  const access = await requireBillingAdmin()
  if (!culqiConfigured()) {
    throw new Error('El cobro automático todavía no está habilitado.')
  }
  const tokenId = typeof input?.tokenId === 'string' ? input.tokenId.trim() : ''
  if (!isCulqiCardTokenId(tokenId)) {
    throw new Error('La tarjeta no es válida para el cobro automático. Yape no permite renovaciones; usa una tarjeta.')
  }
  if (input?.tyc !== true) {
    throw new Error('Debes aceptar los términos del cobro automático para continuar.')
  }

  const state = await getBillingState(access.gymId)
  const subscription = state.subscription
  const providerActive = subscription.providerSubscriptionStatus !== 'canceled'
    && subscription.providerSubscriptionStatus !== 'finished'
  if (subscription.autoRenewEnabled && subscription.providerSubscriptionId && providerActive) {
    return buildOverview(access.gymId, access.gym, access.user.email)
  }
  if (state.status === 'trialing') {
    throw new Error('Primero paga la factura de tu plan. Después podrás activar el cobro automático para las siguientes renovaciones.')
  }
  if (state.status !== 'active') {
    throw new Error('Activa tu suscripción pagando la factura pendiente antes de programar el cobro automático.')
  }
  const currency = state.plan.currency.trim().toUpperCase()
  if (currency !== 'PEN') {
    throw new Error('El cobro automático está disponible sólo en soles peruanos.')
  }
  const amountCents = Math.round(state.plan.price * 100)
  if (amountCents < CULQI_MIN_AMOUNT_CENTS || amountCents > CULQI_MAX_AMOUNT_CENTS) {
    throw new Error('El monto de tu plan no es compatible con el cobro automático de Culqi.')
  }

  const address = (input.address ?? access.gym.address ?? '').trim()
  const city = (input.city ?? '').trim()
  const phone = (input.phone ?? access.gym.phone ?? '').trim()

  let customerId = subscription.providerCustomerId
  if (!customerId) {
    if (!address || !city) {
      throw new Error('Completa la dirección y la ciudad de facturación para registrar la tarjeta.')
    }
    const [firstName, ...restName] = access.user.name.trim().split(/\s+/)
    const customer = await createCulqiCustomer({
      firstName: sanitizeCulqiHolderName(firstName) || 'Cliente',
      lastName: sanitizeCulqiHolderName(restName.join(' ')) || 'Pulso',
      email: access.user.email,
      address,
      city,
      phone,
    })
    customerId = customer.id
    await updateCulqiSubscriptionState(access.gymId, { providerCustomerId: customerId })
  }

  const card = await createCulqiCard({ customerId, tokenId, validate: false })
  const providerPlanId = await ensureCulqiRecurringPlan({
    planId: state.plan.id,
    planName: state.plan.name,
    amountCents,
    currency,
  })
  const providerSubscription = await createCulqiSubscription({
    cardId: card.id,
    planId: providerPlanId,
    gymId: access.gymId,
    localPlanId: state.plan.id,
    localSubscriptionId: subscription.id,
  })

  await updateCulqiSubscriptionState(access.gymId, {
    ...culqiSubscriptionState(providerSubscription),
    autoRenewEnabled: true,
    providerCustomerId: customerId,
    providerCardId: card.id,
    providerCardBrand: card.brand,
    providerCardLast4: card.last4,
    providerPlanId,
  })
  revalidateBilling()
  return buildOverview(access.gymId, access.gym, access.user.email)
}

/** Detiene los cobros futuros sin cancelar el plan ya pagado. */
export async function disableCulqiAutoRenew(): Promise<BillingOverview> {
  const access = await requireBillingAdmin()
  const state = await getBillingState(access.gymId)
  const providerSubscriptionId = state.subscription.providerSubscriptionId
  const providerActive = providerSubscriptionId
    ? state.subscription.providerSubscriptionStatus !== 'canceled'
      && state.subscription.providerSubscriptionStatus !== 'finished'
    : false

  if (providerSubscriptionId && providerActive) {
    try {
      await cancelCulqiSubscription(providerSubscriptionId)
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'billing.culqi_autorenew_cancel_failed',
        gymId: access.gymId,
        providerSubscriptionId,
        message: error instanceof Error ? error.message : String(error),
      }))
      throw new Error('No pudimos cancelar el cobro automático en Culqi. No se desactivó para evitar cargos inesperados; vuelve a intentarlo o contacta a soporte.')
    }
  }

  await updateCulqiSubscriptionState(access.gymId, {
    autoRenewEnabled: false,
    providerSubscriptionStatus: 'canceled',
    providerCanceledAt: new Date(),
    providerNextChargeAt: null,
  })
  revalidateBilling()
  return buildOverview(access.gymId, access.gym, access.user.email)
}

/** Cancela la renovación y anula facturas pendientes sin borrar el historial. */
export async function cancelBillingSubscription(): Promise<BillingOverview> {
  const access = await requireBillingAdmin()
  const state = await getBillingState(access.gymId)
  const providerSubscriptionId = state.subscription.providerSubscriptionId
  const providerActive = providerSubscriptionId
    ? state.subscription.providerSubscriptionStatus !== 'canceled'
      && state.subscription.providerSubscriptionStatus !== 'finished'
    : false
  if (providerSubscriptionId && providerActive) {
    try {
      await cancelCulqiSubscription(providerSubscriptionId)
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'billing.culqi_cancel_failed',
        gymId: access.gymId,
        providerSubscriptionId,
        message: error instanceof Error ? error.message : String(error),
      }))
      throw new Error('No pudimos cancelar el cobro automático en Culqi. La suscripción no se canceló para evitar cargos posteriores; vuelve a intentarlo o contacta a soporte.')
    }
  }

  const now = new Date()
  await db.transaction(async tx => {
    await tx.update(saasInvoices).set({ status: 'void' })
      .where(and(eq(saasInvoices.gymId, access.gymId), eq(saasInvoices.status, 'pending')))
    await tx.update(saasSubscriptions)
      .set({
        status: 'canceled',
        autoRenewEnabled: false,
        providerSubscriptionStatus: providerSubscriptionId ? 'canceled' : state.subscription.providerSubscriptionStatus,
        providerCanceledAt: providerSubscriptionId ? now : state.subscription.providerCanceledAt,
        providerNextChargeAt: null,
        updatedAt: now,
      })
      .where(eq(saasSubscriptions.gymId, access.gymId))
  })
  revalidateBilling()
  return buildOverview(access.gymId, access.gym, access.user.email)
}
