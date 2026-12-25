import { randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, gt, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { gymMembers, gymMemberships, saasInvoices, saasPaymentEvents, saasSubscriptions } from '@/lib/db/schema'
import {
  BILLING_PERIOD_DAYS,
  BILLING_TRIAL_DAYS,
  DEFAULT_SAAS_PLAN_ID,
  billingDaysLeft,
  billingGate,
  effectiveBillingStatus,
  getSaasPlan,
  usagePercent,
  type BillingGate,
  type BillingStatus,
  type SaasPlan,
} from '@/lib/billing'
import type { PaymentOutcome, ProviderPayment } from '@/lib/payments/mercadopago'
import type { CulqiSubscription } from '@/lib/payments/culqi'

type SubscriptionRow = typeof saasSubscriptions.$inferSelect

function addDays(date: Date, days: number) {
  const value = new Date(date)
  value.setUTCDate(value.getUTCDate() + days)
  return value
}

function limaDate(date: Date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function invoiceReference() {
  return `PUL-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`
}

async function findPendingInvoice(gymId: string) {
  const [invoice] = await db.select({ id: saasInvoices.id, dueDate: saasInvoices.dueDate })
    .from(saasInvoices)
    .where(and(eq(saasInvoices.gymId, gymId), eq(saasInvoices.status, 'pending')))
    .limit(1)
  return invoice ?? null
}

/** Factura pendiente completa, necesaria para conciliar cargos recurrentes. */
export async function findPendingInvoiceForGym(gymId: string) {
  const [invoice] = await db.select().from(saasInvoices)
    .where(and(eq(saasInvoices.gymId, gymId), eq(saasInvoices.status, 'pending')))
    .limit(1)
  return invoice ?? null
}

async function insertPendingInvoice(
  executor: Pick<typeof db, 'insert'>,
  gymId: string,
  plan: SaasPlan,
) {
  const start = new Date()
  const end = addDays(start, BILLING_PERIOD_DAYS)
  const [invoice] = await executor.insert(saasInvoices).values({
    id: randomUUID(),
    gymId,
    planId: plan.id,
    planName: plan.name,
    amount: plan.price,
    currency: plan.currency,
    status: 'pending',
    periodStart: limaDate(start),
    periodEnd: limaDate(end),
    dueDate: limaDate(start),
    reference: invoiceReference(),
  }).returning()
  return invoice
}

export async function createPendingInvoice(gymId: string, plan: SaasPlan) {
  return insertPendingInvoice(db, gymId, plan)
}

async function refreshSubscription(row: SubscriptionRow): Promise<SubscriptionRow> {
  const now = new Date()
  const status = effectiveBillingStatus(row, now)
  if (status === row.status) return row

  // Bloqueo de fila durante toda la decisión: evita que dos ejecuciones
  // concurrentes del cron emitan dos facturas pending para el mismo gimnasio.
  return db.transaction(async tx => {
    const [locked] = await tx.select().from(saasSubscriptions)
      .where(eq(saasSubscriptions.id, row.id)).for('update').limit(1)
    if (!locked) return row
    const effective = effectiveBillingStatus(locked, now)
    if (effective === locked.status) return locked

    if (effective === 'past_due') {
      const plan = getSaasPlan(locked.planId)
      const [pending] = await tx.select({ id: saasInvoices.id }).from(saasInvoices)
        .where(and(eq(saasInvoices.gymId, locked.gymId), eq(saasInvoices.status, 'pending')))
        .limit(1)
      const start = now
      const end = addDays(start, BILLING_PERIOD_DAYS)
      if (!pending) {
        await tx.insert(saasInvoices).values({
          id: randomUUID(),
          gymId: locked.gymId,
          planId: plan.id,
          planName: plan.name,
          amount: plan.price,
          currency: plan.currency,
          status: 'pending',
          periodStart: limaDate(start),
          periodEnd: limaDate(end),
          dueDate: limaDate(start),
          reference: invoiceReference(),
        })
      } else {
        // La factura pudo emitirse durante la prueba. Al vencer el servicio el
        // período pagado y el inicio de la gracia corren desde hoy, no desde la
        // fecha en que se generó la factura.
        await tx.update(saasInvoices).set({
          periodStart: limaDate(start),
          periodEnd: limaDate(end),
          dueDate: limaDate(start),
        }).where(eq(saasInvoices.id, pending.id))
      }
      const [updated] = await tx.update(saasSubscriptions).set({
        status: 'past_due',
        currentPeriodStart: start,
        currentPeriodEnd: end,
        updatedAt: now,
      }).where(eq(saasSubscriptions.id, locked.id)).returning()
      return updated ?? locked
    }

    const [updated] = await tx.update(saasSubscriptions).set({ status: effective, updatedAt: now })
      .where(eq(saasSubscriptions.id, locked.id)).returning()
    return updated ?? locked
  })
}

/**
 * Cada gimnasio tiene una suscripción. Si todavía no existe se crea una prueba
 * de 14 días; si la prueba o el período pagado vencieron, se genera la factura
 * pendiente una sola vez.
 */
export async function ensureGymSubscription(gymId: string): Promise<SubscriptionRow> {
  const [existing] = await db.select().from(saasSubscriptions)
    .where(eq(saasSubscriptions.gymId, gymId)).limit(1)
  if (existing) return refreshSubscription(existing)

  const now = new Date()
  const trialEndsAt = addDays(now, BILLING_TRIAL_DAYS)
  await db.insert(saasSubscriptions).values({
    id: randomUUID(),
    gymId,
    planId: DEFAULT_SAAS_PLAN_ID,
    status: 'trialing',
    trialEndsAt,
    currentPeriodStart: now,
    currentPeriodEnd: trialEndsAt,
  }).onConflictDoNothing()

  const [created] = await db.select().from(saasSubscriptions)
    .where(eq(saasSubscriptions.gymId, gymId)).limit(1)
  if (!created) throw new Error('No se pudo iniciar la suscripción del gimnasio.')
  return created
}

export type BillingCounts = {
  members: number
  staff: number
  memberLimit: number
  staffLimit: number
  memberPercent: number
  staffPercent: number
}

export async function getBillingCounts(gymId: string, plan: SaasPlan): Promise<BillingCounts> {
  const [memberRows, staffRows] = await Promise.all([
    db.select({ value: count() }).from(gymMembers).where(eq(gymMembers.gymId, gymId)),
    db.select({ value: count() }).from(gymMemberships)
      .where(and(
        eq(gymMemberships.gymId, gymId),
        eq(gymMemberships.role, 'staff'),
        eq(gymMemberships.isActive, true),
      )),
  ])
  const members = Number(memberRows[0]?.value ?? 0)
  const staff = Number(staffRows[0]?.value ?? 0)
  return {
    members,
    staff,
    memberLimit: plan.limits.members,
    staffLimit: plan.limits.staff,
    memberPercent: usagePercent(members, plan.limits.members),
    staffPercent: usagePercent(staff, plan.limits.staff),
  }
}

export type BillingInvoices = Awaited<ReturnType<typeof getBillingInvoices>>

export async function getBillingInvoices(gymId: string) {
  return db.select({
    id: saasInvoices.id,
    planId: saasInvoices.planId,
    planName: saasInvoices.planName,
    amount: saasInvoices.amount,
    currency: saasInvoices.currency,
    status: saasInvoices.status,
    periodStart: saasInvoices.periodStart,
    periodEnd: saasInvoices.periodEnd,
    dueDate: saasInvoices.dueDate,
    paidAt: saasInvoices.paidAt,
    reference: saasInvoices.reference,
    provider: saasInvoices.provider,
    providerPreferenceId: saasInvoices.providerPreferenceId,
    providerPaymentId: saasInvoices.providerPaymentId,
    checkoutUrl: saasInvoices.checkoutUrl,
    paymentMethod: saasInvoices.paymentMethod,
    createdAt: saasInvoices.createdAt,
  }).from(saasInvoices)
    .where(eq(saasInvoices.gymId, gymId))
    .orderBy(desc(saasInvoices.createdAt))
    .limit(24)
}

export async function getBillingState(gymId: string) {
  const subscription = await ensureGymSubscription(gymId)
  const plan = getSaasPlan(subscription.planId)
  const status: BillingStatus = effectiveBillingStatus(subscription)
  const [counts, invoices] = await Promise.all([
    getBillingCounts(gymId, plan),
    getBillingInvoices(gymId),
  ])
  const deadline = status === 'trialing'
    ? subscription.trialEndsAt
    : status === 'active'
      ? subscription.currentPeriodEnd
      : null
  const pendingInvoice = invoices.find(invoice => invoice.status === 'pending')
  return {
    subscription,
    plan,
    status,
    counts,
    invoices,
    daysLeft: billingDaysLeft(subscription, status),
    deadline: deadline?.toISOString() ?? null,
    gate: billingGate({ status, deadline, dueDate: pendingInvoice?.dueDate ?? null }),
    hasPendingInvoice: Boolean(pendingInvoice),
  }
}

/** Estado ligero para el aviso global del panel, sin contar socios ni equipo. */
export async function getBillingGateForGym(gymId: string): Promise<BillingGate> {
  const subscription = await ensureGymSubscription(gymId)
  const status = effectiveBillingStatus(subscription)
  const pending = status === 'past_due' ? await findPendingInvoice(gymId) : null
  return billingGate({
    status,
    deadline: status === 'trialing' ? subscription.trialEndsAt : subscription.currentPeriodEnd,
    dueDate: pending?.dueDate ?? null,
  })
}

/**
 * Bloquea altas que superen los límites del plan. El mensaje guía al dueño a
 * la sección de suscripción en lugar de dejar un error técnico.
 */
export async function assertGymLimit(gymId: string, kind: 'members' | 'staff') {
  const subscription = await ensureGymSubscription(gymId)
  const plan = getSaasPlan(subscription.planId)
  const counts = await getBillingCounts(gymId, plan)
  const used = kind === 'members' ? counts.members : counts.staff
  const limit = kind === 'members' ? plan.limits.members : plan.limits.staff
  if (used >= limit) {
    const label = kind === 'members' ? 'socios registrados' : 'cuentas de equipo'
    throw new Error(`El plan ${plan.name} incluye hasta ${limit} ${label}. Mejora tu plan en Suscripción para seguir creciendo.`)
  }
}

/**
 * El bloqueo por impago es gradual: se impide crecer (nuevos socios, cuentas
 * de equipo) pero se conserva la lectura y la exportación de datos.
 */
export async function assertGymOperational(gymId: string) {
  const gate = await getBillingGateForGym(gymId)
  if (gate.level === 'restricted') {
    throw new Error('Tu suscripción está suspendida por falta de pago. Regulariza el cobro en Suscripción; tus datos siguen disponibles para exportar.')
  }
}

export type InvoicePaymentDetails = {
  provider: string
  paymentId: string
  method: string | null
}

export async function markInvoiceAsPaid(
  gymId: string,
  invoiceId: string,
  details?: InvoicePaymentDetails,
) {
  if (details) {
    const [conflict] = await db.select({ id: saasInvoices.id }).from(saasInvoices)
      .where(eq(saasInvoices.providerPaymentId, details.paymentId))
      .limit(1)
    if (conflict && conflict.id !== invoiceId) {
      throw new Error('Este pago ya está asociado a otra factura.')
    }
  }

  return db.transaction(async tx => {
    const [invoice] = await tx.select().from(saasInvoices)
      .where(and(eq(saasInvoices.id, invoiceId), eq(saasInvoices.gymId, gymId)))
      .limit(1)
      .for('update')
    if (!invoice) throw new Error('No encontramos esta factura.')
    if (invoice.status === 'paid') return invoice
    if (invoice.status !== 'pending') throw new Error('Esta factura ya no está disponible.')

    const now = new Date()
    const periodStart = new Date(`${invoice.periodStart}T12:00:00Z`)
    const periodEnd = new Date(`${invoice.periodEnd}T12:00:00Z`)
    const [paid] = await tx.update(saasInvoices)
      .set({
        status: 'paid',
        paidAt: now,
        ...(details ? {
          provider: details.provider,
          providerPaymentId: details.paymentId,
          paymentMethod: details.method,
          checkoutUrl: null,
        } : {}),
      })
      .where(eq(saasInvoices.id, invoice.id))
      .returning()
    // Upsert: un pago siempre deja la suscripción activa aunque la fila no
    // existiera todavía (por ejemplo, una factura emitida por administración).
    await tx.insert(saasSubscriptions).values({
      id: randomUUID(),
      gymId,
      planId: invoice.planId,
      status: 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: saasSubscriptions.gymId,
      set: {
        planId: invoice.planId,
        status: 'active',
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        updatedAt: now,
      },
    })
    await tx.update(saasInvoices).set({ status: 'void' })
      .where(and(
        eq(saasInvoices.gymId, gymId),
        eq(saasInvoices.status, 'pending'),
        sql`${saasInvoices.id} <> ${invoice.id}`,
      ))
    return paid
  })
}

export type ProviderEventResult = {
  status: 'processed' | 'duplicate' | 'ignored' | 'unmatched'
  gymId?: string | null
  invoiceId?: string | null
  outcome?: string
}

async function finalizeProviderEvent(
  eventRowId: string,
  values: {
    outcome: string
    gymId?: string | null
    invoiceId?: string | null
    providerPaymentId?: string | null
  },
) {
  await db.update(saasPaymentEvents).set({
    ...values,
    processedAt: new Date(),
  }).where(eq(saasPaymentEvents.id, eventRowId))
}

async function markInvoiceAsRefunded(
  gymId: string,
  invoiceId: string,
  paymentId: string,
) {
  return db.transaction(async tx => {
    const [invoice] = await tx.select().from(saasInvoices)
      .where(and(eq(saasInvoices.id, invoiceId), eq(saasInvoices.gymId, gymId)))
      .limit(1)
      .for('update')
    if (!invoice || invoice.status !== 'paid' || invoice.providerPaymentId !== paymentId) {
      return false
    }

    const now = new Date()
    await tx.update(saasInvoices).set({ status: 'refunded' }).where(eq(saasInvoices.id, invoice.id))

    const [pending] = await tx.select({ id: saasInvoices.id }).from(saasInvoices)
      .where(and(eq(saasInvoices.gymId, gymId), eq(saasInvoices.status, 'pending')))
      .limit(1)
    if (!pending) {
      const plan = getSaasPlan(invoice.planId)
      const end = addDays(now, BILLING_PERIOD_DAYS)
      await tx.insert(saasInvoices).values({
        id: randomUUID(),
        gymId,
        planId: plan.id,
        planName: plan.name,
        amount: plan.price,
        currency: plan.currency,
        status: 'pending',
        periodStart: limaDate(now),
        periodEnd: limaDate(end),
        dueDate: limaDate(now),
        reference: invoiceReference(),
      })
    }

    await tx.insert(saasSubscriptions).values({
      id: randomUUID(),
      gymId,
      planId: invoice.planId,
      status: 'past_due',
      currentPeriodStart: now,
      currentPeriodEnd: now,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: saasSubscriptions.gymId,
      set: {
        status: 'past_due',
        currentPeriodStart: now,
        currentPeriodEnd: now,
        updatedAt: now,
      },
    })
    return true
  })
}

/**
 * Procesa una notificación del proveedor de pagos de forma idempotente.
 *
 * 1. Registra el evento con `event_id` único (los reintentos no duplican).
 * 2. Sólo considera pagos aprobados, reembolsados o contracargos.
 * 3. Verifica que el monto, la moneda y la factura coincidan antes de activar.
 * 4. Si otra notificación llegó primero, la factura ya pagada no se vuelve a tocar.
 */
export async function recordProviderEvent(input: {
  provider: string
  eventId: string
  eventType: string
  payload: Record<string, unknown>
  payment?: ProviderPayment | null
  outcome?: PaymentOutcome | null
}): Promise<ProviderEventResult> {
  const [inserted] = await db.insert(saasPaymentEvents).values({
    id: randomUUID(),
    provider: input.provider,
    eventId: input.eventId,
    eventType: input.eventType,
    payload: input.payload,
  }).onConflictDoNothing().returning({ id: saasPaymentEvents.id })

  let eventRowId = inserted?.id
  if (!eventRowId) {
    const [existing] = await db.select().from(saasPaymentEvents)
      .where(eq(saasPaymentEvents.eventId, input.eventId))
      .limit(1)
    if (!existing) throw new Error('No pudimos registrar el evento de pago.')
    if (existing.processedAt) {
      return {
        status: 'duplicate',
        gymId: existing.gymId,
        invoiceId: existing.invoiceId,
        outcome: existing.outcome ?? undefined,
      }
    }
    // Un intento anterior falló; se reintenta el mismo evento en lugar de perderlo.
    eventRowId = existing.id
  }

  if (input.eventType !== 'payment' || !input.payment || !input.outcome) {
    await finalizeProviderEvent(eventRowId, { outcome: 'ignored' })
    return { status: 'ignored' }
  }

  const payment = input.payment
  const external = payment.externalReference
  if (!external || !/^[\da-f-]{36}$/i.test(external)) {
    await finalizeProviderEvent(eventRowId, {
      outcome: 'unmatched_reference',
      providerPaymentId: payment.id,
    })
    return { status: 'unmatched', outcome: 'unmatched_reference' }
  }

  const [invoice] = await db.select().from(saasInvoices)
    .where(eq(saasInvoices.id, external)).limit(1)
  if (!invoice) {
    await finalizeProviderEvent(eventRowId, {
      outcome: 'invoice_not_found',
      providerPaymentId: payment.id,
    })
    return { status: 'unmatched', outcome: 'invoice_not_found' }
  }
  // Una factura pendiente puede pagarse con cualquiera de las pasarelas
  // habilitadas: `provider` sólo representa el último intento. Una factura ya
  // pagada, en cambio, sólo puede devolverse por el proveedor que la cobró.
  if (invoice.status !== 'pending' && invoice.provider && invoice.provider !== input.provider) {
    await finalizeProviderEvent(eventRowId, {
      outcome: 'provider_mismatch',
      gymId: invoice.gymId,
      invoiceId: invoice.id,
      providerPaymentId: payment.id,
    })
    return { status: 'unmatched', gymId: invoice.gymId, invoiceId: invoice.id, outcome: 'provider_mismatch' }
  }

  const expectedAmount = Number(invoice.amount)
  const amountMatches = Number.isFinite(payment.amount)
    && Math.abs(expectedAmount - payment.amount) <= 0.009
  const currencyMatches = invoice.currency.trim().toUpperCase() === payment.currency.trim().toUpperCase()
  if (!amountMatches || !currencyMatches) {
    await finalizeProviderEvent(eventRowId, {
      outcome: 'amount_mismatch',
      gymId: invoice.gymId,
      invoiceId: invoice.id,
      providerPaymentId: payment.id,
    })
    return { status: 'unmatched', gymId: invoice.gymId, invoiceId: invoice.id, outcome: 'amount_mismatch' }
  }

  if (input.outcome === 'paid') {
    if (invoice.status === 'paid') {
      const outcome = invoice.providerPaymentId === payment.id ? 'duplicate_payment' : 'overpaid'
      await finalizeProviderEvent(eventRowId, {
        outcome,
        gymId: invoice.gymId,
        invoiceId: invoice.id,
        providerPaymentId: payment.id,
      })
      return {
        status: outcome === 'duplicate_payment' ? 'duplicate' : 'unmatched',
        gymId: invoice.gymId,
        invoiceId: invoice.id,
        outcome,
      }
    }
    if (invoice.status !== 'pending') {
      await finalizeProviderEvent(eventRowId, {
        outcome: 'invoice_not_payable',
        gymId: invoice.gymId,
        invoiceId: invoice.id,
        providerPaymentId: payment.id,
      })
      return { status: 'unmatched', gymId: invoice.gymId, invoiceId: invoice.id, outcome: 'invoice_not_payable' }
    }

    await markInvoiceAsPaid(invoice.gymId, invoice.id, {
      provider: input.provider,
      paymentId: payment.id,
      method: payment.paymentMethod,
    })
    await finalizeProviderEvent(eventRowId, {
      outcome: 'paid',
      gymId: invoice.gymId,
      invoiceId: invoice.id,
      providerPaymentId: payment.id,
    })
    return { status: 'processed', gymId: invoice.gymId, invoiceId: invoice.id, outcome: 'paid' }
  }

  if (input.outcome === 'refunded') {
    const refunded = await markInvoiceAsRefunded(invoice.gymId, invoice.id, payment.id)
    const outcome = refunded ? 'refunded' : 'refund_not_matched'
    await finalizeProviderEvent(eventRowId, {
      outcome,
      gymId: invoice.gymId,
      invoiceId: invoice.id,
      providerPaymentId: payment.id,
    })
    return {
      status: refunded ? 'processed' : 'unmatched',
      gymId: invoice.gymId,
      invoiceId: invoice.id,
      outcome,
    }
  }

  await finalizeProviderEvent(eventRowId, {
    outcome: input.outcome,
    gymId: invoice.gymId,
    invoiceId: invoice.id,
    providerPaymentId: payment.id,
  })
  return { status: 'processed', gymId: invoice.gymId, invoiceId: invoice.id, outcome: input.outcome }
}

export type CulqiSubscriptionStateInput = {
  providerCustomerId?: string | null
  providerCardId?: string | null
  providerCardBrand?: string | null
  providerCardLast4?: string | null
  providerPlanId?: string | null
  providerSubscriptionId?: string | null
  providerSubscriptionStatus?: string | null
  providerNextChargeAt?: Date | null
  providerCanceledAt?: Date | null
  autoRenewEnabled?: boolean
}

/** Busca el gimnasio dueño de una suscripción recurrente de Culqi. */
export async function findSubscriptionByProviderId(providerSubscriptionId: string) {
  const [row] = await db.select().from(saasSubscriptions)
    .where(eq(saasSubscriptions.providerSubscriptionId, providerSubscriptionId.trim()))
    .limit(1)
  return row ?? null
}

export async function findSubscriptionByGymId(gymId: string) {
  const [row] = await db.select().from(saasSubscriptions)
    .where(eq(saasSubscriptions.gymId, gymId))
    .limit(1)
  return row ?? null
}

export async function findSubscriptionById(subscriptionId: string) {
  const [row] = await db.select().from(saasSubscriptions)
    .where(eq(saasSubscriptions.id, subscriptionId))
    .limit(1)
  return row ?? null
}

/**
 * Traduce el estado de Culqi al vínculo local. Omite los campos desconocidos
 * para no borrar la tarjeta guardada cuando el webhook sólo trae un resumen.
 */
export function culqiSubscriptionState(subscription: CulqiSubscription): CulqiSubscriptionStateInput {
  const ended = subscription.status === 'canceled' || subscription.status === 'finished'
  const state: CulqiSubscriptionStateInput = {
    providerSubscriptionId: subscription.id,
    providerSubscriptionStatus: subscription.status,
  }
  if (subscription.customerId) state.providerCustomerId = subscription.customerId
  if (subscription.planId) state.providerPlanId = subscription.planId
  if (subscription.cardId) state.providerCardId = subscription.cardId
  if (subscription.cardBrand) state.providerCardBrand = subscription.cardBrand
  if (subscription.cardLast4) state.providerCardLast4 = subscription.cardLast4

  if (ended) {
    state.autoRenewEnabled = false
    state.providerCanceledAt = new Date()
    state.providerNextChargeAt = null
  } else if (subscription.status !== 'unknown') {
    state.autoRenewEnabled = true
    state.providerCanceledAt = null
    if (subscription.nextBillingDate) state.providerNextChargeAt = subscription.nextBillingDate
  }
  return state
}

/** Guarda el vínculo local con la suscripción recurrente de Culqi. */
export async function updateCulqiSubscriptionState(
  gymId: string,
  input: CulqiSubscriptionStateInput,
) {
  await db.update(saasSubscriptions).set({
    ...input,
    updatedAt: new Date(),
  }).where(eq(saasSubscriptions.gymId, gymId))
}

/** Devuelve una factura pendiente o emite una para el ciclo que empieza. */
export async function ensurePendingInvoiceForGym(gymId: string) {
  const pending = await findPendingInvoiceForGym(gymId)
  if (pending) return pending

  const [subscription] = await db.select({ planId: saasSubscriptions.planId })
    .from(saasSubscriptions)
    .where(eq(saasSubscriptions.gymId, gymId))
    .limit(1)
  return createPendingInvoice(gymId, getSaasPlan(subscription?.planId))
}

/**
 * Registra un evento de ciclo de vida de la suscripción recurrente. Es
 * idempotente por `event_id` y actualiza el vínculo local con Culqi.
 */
export async function recordSubscriptionEvent(input: {
  provider: string
  eventId: string
  eventType: string
  payload: Record<string, unknown>
  outcome: string
  gymId?: string | null
  providerPaymentId?: string | null
  state?: CulqiSubscriptionStateInput
}): Promise<{ status: 'processed' | 'duplicate' | 'ignored'; gymId?: string | null }> {
  const [inserted] = await db.insert(saasPaymentEvents).values({
    id: randomUUID(),
    provider: input.provider,
    eventId: input.eventId,
    eventType: input.eventType,
    payload: input.payload,
  }).onConflictDoNothing().returning({ id: saasPaymentEvents.id })

  let eventRowId = inserted?.id
  if (!eventRowId) {
    const [existing] = await db.select().from(saasPaymentEvents)
      .where(eq(saasPaymentEvents.eventId, input.eventId))
      .limit(1)
    if (!existing) throw new Error('No pudimos registrar el evento de suscripción.')
    if (existing.processedAt) return { status: 'duplicate', gymId: existing.gymId }
    eventRowId = existing.id
  }

  if (!input.gymId) {
    await finalizeProviderEvent(eventRowId, { outcome: 'unmatched_gym' })
    return { status: 'ignored' }
  }

  if (input.state && Object.keys(input.state).length > 0) {
    await updateCulqiSubscriptionState(input.gymId, input.state)
  }

  await finalizeProviderEvent(eventRowId, {
    outcome: input.outcome,
    gymId: input.gymId,
    providerPaymentId: input.providerPaymentId ?? null,
  })
  return { status: 'processed', gymId: input.gymId }
}

/**
 * Concilia el cargo de una suscripción recurrente. Para un cobro aprobado usa
 * la factura pendiente del gimnasio (o la emite) porque el cargo recurrente no
 * nace de un checkout con `invoice_id`. Para una devolución busca la factura
 * que efectivamente cobró ese cargo.
 */
export async function reconcileRecurringCharge(input: {
  gymId: string
  chargeId: string
  outcome: PaymentOutcome
  payment: ProviderPayment
  payload: Record<string, unknown>
  subscriptionId?: string | null
  state?: CulqiSubscriptionStateInput
}): Promise<ProviderEventResult> {
  if (input.state && Object.keys(input.state).length > 0) {
    await updateCulqiSubscriptionState(input.gymId, input.state)
  }

  if (input.outcome === 'refunded') {
    const [invoice] = await db.select({ id: saasInvoices.id }).from(saasInvoices)
      .where(and(
        eq(saasInvoices.gymId, input.gymId),
        eq(saasInvoices.providerPaymentId, input.chargeId),
      ))
      .limit(1)
    const payment: ProviderPayment = { ...input.payment, externalReference: invoice?.id ?? null }
    return recordProviderEvent({
      provider: 'culqi',
      eventId: `charge:${input.chargeId}:refunded`,
      eventType: 'payment',
      payload: input.payload,
      payment,
      outcome: 'refunded',
    })
  }

  if (input.outcome !== 'paid') {
    return recordSubscriptionEvent({
      provider: 'culqi',
      eventId: `subscription-charge:${input.chargeId}:${input.outcome}`,
      eventType: 'subscription_charge',
      payload: input.payload,
      outcome: `subscription_charge_${input.outcome}`,
      gymId: input.gymId,
      providerPaymentId: input.chargeId,
    })
  }

  const invoice = await ensurePendingInvoiceForGym(input.gymId)
  const payment: ProviderPayment = { ...input.payment, externalReference: invoice.id }
  return recordProviderEvent({
    provider: 'culqi',
    eventId: `subscription-charge:${input.chargeId}:paid`,
    eventType: 'payment',
    payload: input.payload,
    payment,
    outcome: 'paid',
  })
}

/** Revisa todas las suscripciones por cursor y emite facturas pendientes una sola vez. */
export async function sweepBillingSubscriptions(batchSize = 200) {
  const size = Math.min(Math.max(Number(batchSize) || 200, 1), 500)
  let cursor: string | null = null
  let checked = 0
  let updated = 0
  while (true) {
    const rows = await db.select().from(saasSubscriptions)
      .where(cursor ? gt(saasSubscriptions.id, cursor) : undefined)
      .orderBy(asc(saasSubscriptions.id))
      .limit(size)
    if (!rows.length) break
    for (const row of rows) {
      try {
        const next = await refreshSubscription(row)
        if (next.status !== row.status) updated += 1
      } catch (error) {
        console.error(JSON.stringify({
          level: 'error',
          event: 'billing.sweep_failed',
          gymId: row.gymId,
          message: error instanceof Error ? error.message : String(error),
        }))
      }
    }
    checked += rows.length
    cursor = rows[rows.length - 1].id
    if (rows.length < size) break
  }
  return { checked, updated }
}
