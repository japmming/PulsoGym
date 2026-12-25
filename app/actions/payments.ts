'use server'

import { and, asc, count, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { requireGymContext } from '@/lib/gym-context'
import { gymAuditLogs, gymMembers, gymProfiles, memberMemberships, membershipPlans, paymentAllocations, payments } from '@/lib/db/schema'
import type { PaymentMethod, PaymentRecord, PaymentStatus } from '@/lib/payment-types'
import { isValidIsoDate, membershipEndDate, paymentAmountInCents } from '@/lib/operation-validation'
import { renewalStartDate } from '@/lib/membership-cycle'
import { applyAllocation, remainingBalance } from '@/lib/payment-cycle'
import { roundMoney } from '@/lib/cash-cycle'
import { sweepOverduePayments } from '@/lib/payments-server'
import { assertNotInClosedCashSession } from '@/lib/cash-session-guard'
import { buildTableResult, normalizeTableQuery, type TableQuery, type TableResult } from '@/lib/pagination'

type NewPaymentInput = {
  memberId: string
  description: string
  amount: number
  method: PaymentMethod
  status: 'paid' | 'pending'
  dueDate: string
  planId: string | null
  startsOn: string | null
}

type UpdatePaymentInput = {
  description: string
  amount: number
  method: PaymentMethod
  dueDate: string
}

type PartialPaymentInput = {
  amount: number
  method: PaymentMethod
  note: string
}

const methods = new Set<PaymentMethod>(['cash', 'yape', 'transfer', 'card'])
const ID_PATTERN = /^[\da-f-]{36}$/i

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

async function gymToday(gymId: string): Promise<string> {
  const [profile] = await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles)
    .where(eq(gymProfiles.id, gymId)).limit(1)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: profile?.timezone ?? 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

function revalidateFinanceViews() {
  revalidatePath('/resumen')
  revalidatePath('/finanzas')
  revalidatePath('/socios')
  revalidatePath('/planes')
  revalidatePath('/portal')
  revalidatePath('/check-in')
}

type PaymentRow = Pick<typeof payments.$inferSelect, 'id' | 'memberName' | 'description' | 'amount' | 'amountPaid' | 'currency' | 'method' | 'status' | 'dueDate' | 'paidAt' | 'reference' | 'memberId' | 'planId' | 'startsOn' | 'membershipId' | 'voidedAt' | 'voidReason' | 'createdAt'>

function toPaymentRecord(row: PaymentRow): PaymentRecord {
  return {
    id: row.id,
    memberName: row.memberName,
    description: row.description,
    amount: row.amount,
    amountPaid: row.amountPaid,
    balance: remainingBalance(row.amount, row.amountPaid),
    currency: row.currency.trim(),
    method: row.method as PaymentMethod,
    status: row.status as PaymentStatus,
    dueDate: row.dueDate,
    paidAt: row.paidAt?.toISOString() ?? null,
    reference: row.reference,
    memberId: row.memberId,
    planId: row.planId,
    startsOn: row.startsOn,
    membershipId: row.membershipId,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason,
    createdAt: row.createdAt.toISOString(),
  }
}

/**
 * Crea la membresía asociada a un cobro cuando queda totalmente pagado.
 * Recalcula el inicio con el vencimiento más reciente para no perder días si
 * el socio renovó o pagó otras cuotas mientras la cuenta estaba pendiente.
 */
async function createMembershipForPayment(
  tx: Tx,
  payment: typeof payments.$inferSelect,
  context: { userId: string; gymId: string; today: string },
): Promise<{ membershipId: string; startsOn: string } | null> {
  if (!payment.planId || !payment.memberId) return null
  if (payment.membershipId) return { membershipId: payment.membershipId, startsOn: payment.startsOn ?? context.today }

  const [[member], [plan]] = await Promise.all([
    tx.select({ id: gymMembers.id, name: gymMembers.name }).from(gymMembers)
      .where(and(eq(gymMembers.id, payment.memberId), eq(gymMembers.gymId, context.gymId))).limit(1),
    tx.select().from(membershipPlans)
      .where(and(eq(membershipPlans.id, payment.planId), eq(membershipPlans.gymId, context.gymId))).limit(1),
  ])
  if (!member || !plan) throw new Error('The linked member or plan no longer exists')

  const [latest] = await tx.select({ endsOn: memberMemberships.endsOn }).from(memberMemberships)
    .where(and(
      eq(memberMemberships.gymId, context.gymId),
      eq(memberMemberships.memberId, member.id),
      eq(memberMemberships.status, 'active'),
      gte(memberMemberships.endsOn, context.today),
    ))
    .orderBy(desc(memberMemberships.endsOn)).limit(1)

  const startsOn = renewalStartDate(latest?.endsOn ?? null, context.today, payment.startsOn ?? context.today)
  const membershipId = randomUUID()
  await tx.insert(memberMemberships).values({
    id: membershipId,
    gymId: context.gymId,
    userId: context.userId,
    memberId: member.id,
    memberName: member.name,
    planId: plan.id,
    startsOn,
    endsOn: membershipEndDate(startsOn, plan.durationDays),
  })
  return { membershipId, startsOn }
}

const paymentColumns = {
  id: payments.id,
  memberName: payments.memberName,
  description: payments.description,
  amount: payments.amount,
  amountPaid: payments.amountPaid,
  currency: payments.currency,
  method: payments.method,
  status: payments.status,
  dueDate: payments.dueDate,
  paidAt: payments.paidAt,
  reference: payments.reference,
  memberId: payments.memberId,
  planId: payments.planId,
  startsOn: payments.startsOn,
  membershipId: payments.membershipId,
  voidedAt: payments.voidedAt,
  voidReason: payments.voidReason,
  createdAt: payments.createdAt,
}

export async function getPayments(): Promise<PaymentRecord[]> {
  const { gymId } = await requireGymContext('finance.view')
  // Paso automático a vencido: se ejecuta de forma perezosa al abrir finanzas
  // y también desde el cron, para no depender de una tarea externa.
  await sweepOverduePayments(gymId)
  const rows = await db.select(paymentColumns)
    .from(payments).where(eq(payments.gymId, gymId)).orderBy(desc(payments.createdAt))
  return rows.map(toPaymentRecord)
}

export type PaymentStats = {
  outstandingCount: number
  pendingTotal: number
  partialCount: number
  overdueCount: number
  averageTicket: number
}

/** Métricas del libro de pagos agregadas en SQL, sin cargar el historial completo. */
export async function getPaymentStats(): Promise<PaymentStats> {
  const { gymId } = await requireGymContext('finance.view')
  const [stats] = await db.select({
    outstandingCount: sql<number>`count(*) filter (where ${payments.status} in ('pending', 'overdue'))::int`,
    pendingTotal: sql<string>`coalesce(sum(case when ${payments.status} in ('pending', 'overdue') then greatest(0, ${payments.amount} - ${payments.amountPaid}) else 0 end), 0)::text`,
    partialCount: sql<number>`count(*) filter (where ${payments.status} in ('pending', 'overdue') and ${payments.amountPaid} > 0)::int`,
    overdueCount: sql<number>`count(*) filter (where ${payments.status} = 'overdue')::int`,
    paidCount: sql<number>`count(*) filter (where ${payments.status} = 'paid')::int`,
    paidTotal: sql<string>`coalesce(sum(case when ${payments.status} = 'paid' then ${payments.amount} else 0 end), 0)::text`,
  }).from(payments).where(eq(payments.gymId, gymId))
  const paidCount = Number(stats?.paidCount ?? 0)
  return {
    outstandingCount: Number(stats?.outstandingCount ?? 0),
    pendingTotal: roundMoney(Number(stats?.pendingTotal ?? 0)),
    partialCount: Number(stats?.partialCount ?? 0),
    overdueCount: Number(stats?.overdueCount ?? 0),
    averageTicket: paidCount ? roundMoney(Number(stats?.paidTotal ?? 0) / paidCount) : 0,
  }
}

const PAYMENT_SORTS = ['createdAt', 'amount', 'memberName', 'dueDate', 'status'] as const
const PAYMENT_STATUSES: PaymentStatus[] = ['paid', 'pending', 'overdue', 'voided', 'refunded']
export type PaymentTableQuery = TableQuery & { status?: string | null }

/** Historial paginado y filtrado en SQL, sin transferir el libro completo. */
export async function listPayments(query: PaymentTableQuery = {}): Promise<TableResult<PaymentRecord>> {
  const { gymId } = await requireGymContext('finance.view')
  await sweepOverduePayments(gymId)
  const parsed = normalizeTableQuery(query, PAYMENT_SORTS)
  const search = parsed.search.toLocaleLowerCase('es')
  const status = typeof query.status === 'string' && PAYMENT_STATUSES.includes(query.status as PaymentStatus)
    ? query.status as PaymentStatus
    : null
  const conditions = [eq(payments.gymId, gymId)]
  if (status) conditions.push(eq(payments.status, status))
  if (search) {
    conditions.push(sql`position(${search} in lower(concat(${payments.memberName}, ' ', ${payments.description}, ' ', coalesce(${payments.reference}, ''), ' ', coalesce(${payments.voidReason}, '')))) > 0`)
  }
  const where = and(...conditions)
  const sortColumn = parsed.sort === 'amount' ? payments.amount
    : parsed.sort === 'memberName' ? payments.memberName
      : parsed.sort === 'dueDate' ? payments.dueDate
        : parsed.sort === 'status' ? payments.status
          : payments.createdAt
  const order = parsed.direction === 'desc' ? desc(sortColumn) : asc(sortColumn)
  const [[countRow], rows] = await Promise.all([
    db.select({ value: count() }).from(payments).where(where),
    db.select(paymentColumns).from(payments).where(where)
      .orderBy(order, desc(payments.createdAt), desc(payments.id))
      .limit(parsed.pageSize).offset(parsed.offset),
  ])
  return buildTableResult(rows.map(toPaymentRecord), Number(countRow?.value ?? 0), parsed)
}

export async function createPayment(input: NewPaymentInput): Promise<PaymentRecord> {
  const { userId, gymId } = await requireGymContext('finance.manage')
  if (!input || typeof input !== 'object') throw new Error('Invalid payment details')
  const memberId = typeof input.memberId === 'string' ? input.memberId : ''
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  const amount = Number(input.amount)
  const dueDate = typeof input.dueDate === 'string' ? input.dueDate : ''
  const startsOn = typeof input.startsOn === 'string' ? input.startsOn : ''
  const planId = typeof input.planId === 'string' && input.planId ? input.planId : null
  const status = input.status === 'pending' ? 'pending' : input.status === 'paid' ? 'paid' : null

  if (!ID_PATTERN.test(memberId) || (planId && !ID_PATTERN.test(planId))) throw new Error('Invalid payment details')
  if ((!planId && !description) || description.length > 160) throw new Error('Invalid payment details')
  const amountInCents = paymentAmountInCents(input.amount)
  if (amountInCents === null) throw new Error('Invalid payment amount')
  if (!methods.has(input.method) || !status) throw new Error('Invalid payment method or status')
  if (dueDate && !isValidIsoDate(dueDate)) throw new Error('Invalid due date')
  if (planId && !isValidIsoDate(startsOn)) throw new Error('Invalid membership start date')

  const [member] = await db.select({ id: gymMembers.id, name: gymMembers.name }).from(gymMembers)
    .where(and(eq(gymMembers.id, memberId), eq(gymMembers.gymId, gymId))).limit(1)
  if (!member) throw new Error('Member not found')

  let plan: typeof membershipPlans.$inferSelect | undefined
  if (planId) {
    const [activePlan] = await db.select().from(membershipPlans)
      .where(and(eq(membershipPlans.id, planId), eq(membershipPlans.gymId, gymId), eq(membershipPlans.isActive, true))).limit(1)
    if (!activePlan) throw new Error('Membership plan is unavailable')
    plan = activePlan
  }

  const amountToCharge = plan ? plan.price : Math.round(amount * 100) / 100
  if (plan && amountInCents !== Math.round(plan.price * 100)) throw new Error('Payment amount does not match the selected plan')
  const today = await gymToday(gymId)
  const finalStatus = status === 'pending' && dueDate && dueDate < today ? 'overdue' : status
  const paymentId = randomUUID()
  const descriptionForPayment = plan ? plan.name : description

  const row = await db.transaction(async tx => {
    const [lockedMember] = await tx.select({ id: gymMembers.id }).from(gymMembers)
      .where(and(eq(gymMembers.id, memberId), eq(gymMembers.gymId, gymId))).for('update').limit(1)
    if (!lockedMember) throw new Error('Member not found')
    let effectiveStart = startsOn
    if (plan) {
      const [latest] = await tx.select({ endsOn: memberMemberships.endsOn }).from(memberMemberships)
        .where(and(
          eq(memberMemberships.gymId, gymId),
          eq(memberMemberships.memberId, member.id),
          eq(memberMemberships.status, 'active'),
          gte(memberMemberships.endsOn, today),
        ))
        .orderBy(desc(memberMemberships.endsOn)).limit(1)
      effectiveStart = renewalStartDate(latest?.endsOn ?? null, today, startsOn)
    }
    const membershipId = plan && finalStatus === 'paid' ? randomUUID() : null
    if (membershipId && plan) {
      await tx.insert(memberMemberships).values({
        id: membershipId,
        gymId,
        userId,
        memberId: member.id,
        memberName: member.name,
        planId: plan.id,
        startsOn: effectiveStart,
        endsOn: membershipEndDate(effectiveStart, plan.durationDays),
      })
    }
    const [createdPayment] = await tx.insert(payments).values({
      id: paymentId,
      gymId,
      userId,
      memberId: member.id,
      memberName: member.name,
      planId: plan?.id ?? null,
      startsOn: plan ? effectiveStart : null,
      membershipId,
      description: descriptionForPayment,
      amount: amountToCharge,
      amountPaid: finalStatus === 'paid' ? amountToCharge : 0,
      method: input.method,
      status: finalStatus,
      dueDate: dueDate || null,
      paidAt: finalStatus === 'paid' ? new Date() : null,
      reference: `PUL-${paymentId.slice(0, 8).toUpperCase()}`,
    }).returning()
    if (finalStatus === 'paid') {
      // Los abonos son la fuente de verdad del dinero recibido: un pago
      // registrado como cobrado también genera su asignación.
      await tx.insert(paymentAllocations).values({
        id: randomUUID(), gymId, paymentId, amount: amountToCharge, method: input.method,
        note: 'Pago registrado', createdByUserId: userId,
      })
    }
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'payment.created', entityType: 'payment', entityId: paymentId,
      metadata: { status: finalStatus, method: input.method, amount: amountToCharge, startsOn: plan ? effectiveStart : null },
    })
    return createdPayment
  })

  revalidateFinanceViews()
  return toPaymentRecord(row)
}

/** Cobra el saldo pendiente completo y activa la membresía si corresponde. */
export async function markPaymentPaid(id: string): Promise<PaymentRecord> {
  const { userId, gymId } = await requireGymContext('finance.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Invalid payment')
  const today = await gymToday(gymId)

  const row = await db.transaction(async tx => {
    const [payment] = await tx.select().from(payments)
      .where(and(eq(payments.id, id), eq(payments.gymId, gymId), inArray(payments.status, ['pending', 'overdue'])))
      .for('update').limit(1)
    if (!payment) throw new Error('Payment not found')

    const remaining = remainingBalance(payment.amount, payment.amountPaid)
    if (remaining <= 0) throw new Error('Este cobro ya no tiene saldo pendiente')

    const membership = await createMembershipForPayment(tx, payment, { userId, gymId, today })
    const [updated] = await tx.update(payments).set({
      status: 'paid',
      amountPaid: payment.amount,
      paidAt: new Date(),
      membershipId: membership?.membershipId ?? payment.membershipId,
      startsOn: membership?.startsOn ?? payment.startsOn,
      updatedAt: new Date(),
    }).where(and(eq(payments.id, payment.id), eq(payments.gymId, gymId))).returning()

    await tx.insert(paymentAllocations).values({
      id: randomUUID(), gymId, paymentId: payment.id, amount: remaining, method: payment.method,
      note: 'Cobro del saldo pendiente', createdByUserId: userId,
    })
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'payment.marked_paid', entityType: 'payment', entityId: payment.id,
      metadata: { amount: remaining, method: payment.method, membershipCreated: Boolean(membership && !payment.membershipId), startsOn: membership?.startsOn ?? payment.startsOn },
    })
    return updated
  })

  revalidateFinanceViews()
  return toPaymentRecord(row)
}

/**
 * Registra un abono parcial. El cobro sigue pendiente (o vencido) hasta cubrir
 * el total; al cubrirlo se activa la membresía y se marca la fecha de pago.
 */
export async function recordPartialPayment(id: string, input: PartialPaymentInput): Promise<PaymentRecord> {
  const { userId, gymId } = await requireGymContext('finance.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Invalid payment')
  if (!input || typeof input !== 'object') throw new Error('Invalid payment amount')
  const amountInCents = paymentAmountInCents(input.amount)
  if (amountInCents === null) throw new Error('El abono debe ser mayor a cero y con dos decimales como máximo')
  if (!methods.has(input.method)) throw new Error('Invalid payment method')
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 200) : ''
  const today = await gymToday(gymId)

  const row = await db.transaction(async tx => {
    const [payment] = await tx.select().from(payments)
      .where(and(eq(payments.id, id), eq(payments.gymId, gymId), inArray(payments.status, ['pending', 'overdue'])))
      .for('update').limit(1)
    if (!payment) throw new Error('Solo se pueden abonar cobros pendientes o vencidos')

    const allocation = amountInCents / 100
    const remaining = remainingBalance(payment.amount, payment.amountPaid)
    if (allocation > remaining) throw new Error('El abono supera el saldo pendiente')
    const applied = applyAllocation(payment.amount, payment.amountPaid, allocation)
    const membership = applied.settled
      ? await createMembershipForPayment(tx, payment, { userId, gymId, today })
      : null

    const [updated] = await tx.update(payments).set({
      amountPaid: applied.amountPaid,
      status: applied.settled ? 'paid' : payment.status,
      paidAt: applied.settled ? new Date() : payment.paidAt,
      membershipId: membership?.membershipId ?? payment.membershipId,
      startsOn: membership?.startsOn ?? payment.startsOn,
      updatedAt: new Date(),
    }).where(and(eq(payments.id, payment.id), eq(payments.gymId, gymId))).returning()

    await tx.insert(paymentAllocations).values({
      id: randomUUID(), gymId, paymentId: payment.id, amount: allocation, method: input.method, note: note || null, createdByUserId: userId,
    })
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'payment.partial_payment', entityType: 'payment', entityId: payment.id,
      metadata: {
        allocation,
        method: input.method,
        amountPaid: applied.amountPaid,
        remaining: applied.remaining,
        settled: applied.settled,
        startsOn: membership?.startsOn ?? payment.startsOn,
      },
    })
    return updated
  })

  revalidateFinanceViews()
  return toPaymentRecord(row)
}

/** Corrige datos de un cobro que todavía no se ha pagado. */
export async function updatePayment(id: string, input: UpdatePaymentInput): Promise<PaymentRecord> {
  const { userId, gymId } = await requireGymContext('finance.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Invalid payment')
  if (!input || typeof input !== 'object') throw new Error('Invalid payment details')
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  const amountInCents = paymentAmountInCents(input.amount)
  const dueDate = typeof input.dueDate === 'string' ? input.dueDate : ''
  if ((!description && !amountInCents) || description.length > 160) throw new Error('Invalid payment details')
  if (amountInCents === null) throw new Error('Invalid payment amount')
  if (!methods.has(input.method)) throw new Error('Invalid payment method')
  if (dueDate && !isValidIsoDate(dueDate)) throw new Error('Invalid due date')
  const today = await gymToday(gymId)

  const row = await db.transaction(async tx => {
    const [payment] = await tx.select().from(payments)
      .where(and(eq(payments.id, id), eq(payments.gymId, gymId), inArray(payments.status, ['pending', 'overdue'])))
      .for('update').limit(1)
    if (!payment) throw new Error('Solo se pueden corregir cobros pendientes o vencidos')
    if (payment.amountPaid > 0) throw new Error('Este cobro ya tiene abonos. Anúlalo y registra un movimiento nuevo.')
    if (payment.membershipId) throw new Error('Este cobro ya activó una membresía y no se puede editar.')

    let finalDescription = description || payment.description
    let finalAmount = amountInCents / 100
    if (payment.planId) {
      // El cobro conserva el concepto y el importe con que se generó. Si el
      // plan cambió de precio después, corregir el método o la fecha no debe
      // alterar el monto histórico del socio.
      finalDescription = payment.description
      finalAmount = payment.amount
    }
    const finalStatus = dueDate && dueDate < today ? 'overdue' : 'pending'

    const [updated] = await tx.update(payments).set({
      description: finalDescription,
      amount: finalAmount,
      method: input.method,
      dueDate: dueDate || null,
      status: finalStatus,
      updatedAt: new Date(),
    }).where(and(eq(payments.id, payment.id), eq(payments.gymId, gymId))).returning()

    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'payment.updated', entityType: 'payment', entityId: payment.id,
      metadata: {
        previousDescription: payment.description,
        previousAmount: payment.amount,
        previousMethod: payment.method,
        previousDueDate: payment.dueDate,
        description: finalDescription,
        amount: finalAmount,
        method: input.method,
        dueDate: dueDate || null,
      },
    })
    return updated
  })

  revalidateFinanceViews()
  return toPaymentRecord(row)
}

/**
 * Anula un cobro ya pagado. No elimina la fila: conserva el importe, el motivo
 * y la fecha. Si el cobro había activado una membresía, también la cancela para
 * que el socio no conserve acceso por un pago revertido.
 */
export async function voidPayment(id: string, reason: string): Promise<PaymentRecord> {
  const { userId, gymId } = await requireGymContext('finance.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Invalid payment')
  const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 240) : ''

  const row = await db.transaction(async tx => {
    const [payment] = await tx.select().from(payments)
      .where(and(eq(payments.id, id), eq(payments.gymId, gymId))).for('update').limit(1)
    if (!payment) throw new Error('Payment not found')
    if (payment.status !== 'paid') throw new Error('Solo se pueden anular cobros ya pagados')

    // Si cualquier abono del cobro entró en un turno cerrado, el arqueo ya fue
    // firmado con ese efectivo y la anulación dejaría el comprobante incoherente.
    const allocations = await tx.select({ createdAt: paymentAllocations.createdAt })
      .from(paymentAllocations)
      .where(and(eq(paymentAllocations.paymentId, payment.id), eq(paymentAllocations.gymId, gymId)))
    const movementDates = [payment.createdAt, ...allocations.map(row => row.createdAt)]
    for (const movementAt of movementDates) {
      await assertNotInClosedCashSession(tx, gymId, movementAt, 'cobro')
    }

    let membershipCancelled = false
    if (payment.membershipId) {
      const [membership] = await tx.select({ id: memberMemberships.id, status: memberMemberships.status }).from(memberMemberships)
        .where(and(eq(memberMemberships.id, payment.membershipId), eq(memberMemberships.gymId, gymId))).limit(1)
      if (membership && (membership.status === 'active' || membership.status === 'paused')) {
        const now = new Date()
        await tx.update(memberMemberships).set({
          status: 'cancelled',
          pausedOn: null,
          pausedUntil: null,
          canceledAt: now,
          cancelReason: cleanReason ? `Pago anulado: ${cleanReason}` : 'Pago anulado por el gimnasio',
          updatedAt: now,
        }).where(and(eq(memberMemberships.id, membership.id), eq(memberMemberships.gymId, gymId)))
        membershipCancelled = true
      }
    }

    const [updated] = await tx.update(payments).set({
      status: 'voided',
      voidedAt: new Date(),
      voidReason: cleanReason || 'Anulación manual',
      updatedAt: new Date(),
    }).where(and(eq(payments.id, payment.id), eq(payments.gymId, gymId))).returning()

    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'payment.voided', entityType: 'payment', entityId: payment.id,
      metadata: {
        amount: payment.amount,
        reason: cleanReason || 'Anulación manual',
        membershipId: payment.membershipId,
        membershipCancelled,
      },
    })
    return updated
  })

  revalidateFinanceViews()
  return toPaymentRecord(row)
}
