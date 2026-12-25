'use server'

import { and, desc, eq, gte, inArray } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { requireGymContext } from '@/lib/gym-context'
import { gymAuditLogs, gymMembers, gymProfiles, memberMemberships, membershipPlans, paymentAllocations, payments } from '@/lib/db/schema'
import { isValidIsoDate, membershipEndDate } from '@/lib/operation-validation'
import { extendMembershipEnd, pausedDayCount, renewalStartDate } from '@/lib/membership-cycle'
import { remainingBalance } from '@/lib/payment-cycle'
import type { PaymentMethod } from '@/lib/payment-types'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery, type TableResult } from '@/lib/pagination'

export type MembershipPlan = typeof membershipPlans.$inferSelect
export type MemberMembership = typeof memberMemberships.$inferSelect

type PlanInput = {
  name: string
  description: string
  price: number
  durationDays: number
  classCredits: number | null
}

const methods = new Set<PaymentMethod>(['cash', 'yape', 'transfer', 'card'])
const ID_PATTERN = /^[\da-f-]{36}$/i

async function assertNoPendingDebt(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], gymId: string, memberId: string) {
  const debts = await tx.select({ id: payments.id, amount: payments.amount, amountPaid: payments.amountPaid, reference: payments.reference })
    .from(payments)
    .where(and(
      eq(payments.gymId, gymId),
      eq(payments.memberId, memberId),
      inArray(payments.status, ['pending', 'overdue']),
    ))
    .limit(1)
  if (debts.length && remainingBalance(debts[0].amount, debts[0].amountPaid) > 0) {
    throw new Error(`El socio tiene una deuda pendiente${debts[0].reference ? ` (${debts[0].reference})` : ''}. Sáldala antes de renovar la membresía.`)
  }
}

function revalidateMembershipViews() {
  revalidatePath('/resumen')
  revalidatePath('/planes')
  revalidatePath('/socios')
  revalidatePath('/finanzas')
  revalidatePath('/check-in')
  revalidatePath('/comunicaciones')
  revalidatePath('/portal')
}

function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

function readPlanInput(input: PlanInput) {
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  const description = typeof input?.description === 'string' ? input.description.trim() : ''
  const price = Number(input?.price)
  const durationDays = Number(input?.durationDays)
  const classCredits = input?.classCredits === null || input?.classCredits === undefined ? null : Number(input?.classCredits)
  if (!name || name.length > 80 || description.length > 240) throw new Error('Revisa el nombre y la descripción del plan')
  if (!Number.isFinite(price) || price < 0 || price > 1_000_000) throw new Error('Precio inválido')
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3660) throw new Error('Duración inválida')
  if (classCredits !== null && (!Number.isInteger(classCredits) || classCredits < 1 || classCredits > 1000)) throw new Error('Créditos inválidos')
  return { name, description, price: Math.round(price * 100) / 100, durationDays, classCredits }
}

export async function getMembershipData() {
  const { gymId } = await requireGymContext('memberships.view')
  const plans = await db.select().from(membershipPlans).where(eq(membershipPlans.gymId, gymId)).orderBy(desc(membershipPlans.createdAt))
  return { plans }
}

export type AssignmentCounts = { total: number; active: number; paused: number; endingSoon: number }

export type MembershipTableQuery = TableQuery & { status?: string | null }

const ASSIGNMENT_SORTS = ['createdAt', 'memberName', 'startsOn', 'endsOn', 'status'] as const

function assignmentCountsFor(assignments: MemberMembership[], timeZone: string): AssignmentCounts {
  const today = todayIn(timeZone)
  const active = assignments.filter(item => item.status === 'active' && item.endsOn >= today && item.startsOn <= today)
  return {
    total: assignments.length,
    active: active.length,
    paused: assignments.filter(item => item.status === 'paused').length,
    endingSoon: active.filter(item => Math.max(0, Math.round((new Date(`${item.endsOn}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86_400_000)) <= 7).length,
  }
}

/** Listado de membresías asignadas paginado en servidor, con búsqueda, estado y agregados. */
export async function listAssignments(query: MembershipTableQuery = {}): Promise<TableResult<MemberMembership> & { counts: AssignmentCounts }> {
  const { gymId } = await requireGymContext('memberships.view')
  const parsed = normalizeTableQuery(query, ASSIGNMENT_SORTS)
  const [rows, profile] = await Promise.all([
    db.select().from(memberMemberships)
      .where(eq(memberMemberships.gymId, gymId))
      .orderBy(desc(memberMemberships.createdAt)),
    db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1),
  ])
  const counts = assignmentCountsFor(rows, profile[0]?.timezone ?? 'America/Lima')
  const search = parsed.search.toLocaleLowerCase('es')
  const status = typeof query.status === 'string' && query.status !== 'Todos' ? query.status : ''
  const filtered = rows.filter(row => {
    const matchesSearch = !search || `${row.memberName} ${row.status}`.toLocaleLowerCase('es').includes(search)
    return matchesSearch && (!status || row.status === status)
  })
  const sorted = [...filtered].sort(compareBy(row => {
    if (parsed.sort === 'memberName') return row.memberName
    if (parsed.sort === 'startsOn') return row.startsOn
    if (parsed.sort === 'endsOn') return row.endsOn
    if (parsed.sort === 'status') return row.status
    return row.createdAt.getTime()
  }, parsed.direction))
  return { ...sliceTable(sorted, parsed), counts }
}

/** Agregados del módulo de membresías, separados de la página consultada. */
export async function getAssignmentCounts(): Promise<AssignmentCounts> {
  const { gymId } = await requireGymContext('memberships.view')
  const [assignments, profile] = await Promise.all([
    db.select().from(memberMemberships).where(eq(memberMemberships.gymId, gymId)),
    db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1),
  ])
  return assignmentCountsFor(assignments, profile[0]?.timezone ?? 'America/Lima')
}

export async function createMembershipPlan(input: PlanInput) {
  const { userId, gymId } = await requireGymContext('plans.manage')
  const data = readPlanInput(input)
  const planId = randomUUID()
  const plan = await db.transaction(async tx => {
    const [created] = await tx.insert(membershipPlans).values({ id: planId, gymId, userId, ...data }).returning()
    await tx.insert(gymAuditLogs).values({ id: randomUUID(), gymId, actorUserId: userId, action: 'membership_plan.created', entityType: 'membership_plan', entityId: planId, metadata: { name: data.name, price: data.price, durationDays: data.durationDays } })
    return created
  })
  revalidateMembershipViews()
  return plan
}

/** Edita un plan sin tocar las membresías ya asignadas: los cambios aplican a las próximas. */
export async function updateMembershipPlan(input: PlanInput & { id: string }) {
  const { userId, gymId } = await requireGymContext('plans.manage')
  const id = typeof input?.id === 'string' ? input.id : ''
  if (!ID_PATTERN.test(id)) throw new Error('Plan inválido')
  const data = readPlanInput(input)
  const plan = await db.transaction(async tx => {
    const [existing] = await tx.select().from(membershipPlans)
      .where(and(eq(membershipPlans.id, id), eq(membershipPlans.gymId, gymId))).for('update').limit(1)
    if (!existing) throw new Error('Plan no encontrado')
    const [updated] = await tx.update(membershipPlans).set({ ...data, updatedAt: new Date() })
      .where(and(eq(membershipPlans.id, id), eq(membershipPlans.gymId, gymId))).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'membership_plan.updated', entityType: 'membership_plan', entityId: id,
      metadata: {
        previousName: existing.name,
        previousPrice: existing.price,
        previousDurationDays: existing.durationDays,
        previousClassCredits: existing.classCredits,
        name: data.name,
        price: data.price,
        durationDays: data.durationDays,
        classCredits: data.classCredits,
      },
    })
    return updated
  })
  revalidateMembershipViews()
  return plan
}

export async function toggleMembershipPlan(id: string) {
  const { userId, gymId } = await requireGymContext('plans.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Plan inválido')
  const updated = await db.transaction(async tx => {
    const [plan] = await tx.select().from(membershipPlans).where(and(eq(membershipPlans.id, id), eq(membershipPlans.gymId, gymId))).for('update').limit(1)
    if (!plan) throw new Error('Plan no encontrado')
    const [result] = await tx.update(membershipPlans).set({ isActive: !plan.isActive, updatedAt: new Date() }).where(and(eq(membershipPlans.id, id), eq(membershipPlans.gymId, gymId))).returning()
    await tx.insert(gymAuditLogs).values({ id: randomUUID(), gymId, actorUserId: userId, action: 'membership_plan.status_changed', entityType: 'membership_plan', entityId: id, metadata: { previousStatus: plan.isActive ? 'active' : 'paused', nextStatus: result.isActive ? 'active' : 'paused' } })
    return result
  })
  revalidateMembershipViews()
  return updated
}

export async function assignMembership(input: { memberId: string; planId: string; startsOn: string }) {
  const { userId, gymId } = await requireGymContext('memberships.manage')
  const memberId = typeof input?.memberId === 'string' ? input.memberId : ''
  const planId = typeof input?.planId === 'string' ? input.planId : ''
  const startsOn = typeof input?.startsOn === 'string' ? input.startsOn : ''
  if (!ID_PATTERN.test(memberId) || !ID_PATTERN.test(planId) || !isValidIsoDate(startsOn)) throw new Error('Revisa los datos de la asignación')
  const [profile] = await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
  const today = todayIn(profile?.timezone ?? 'America/Lima')
  const assignment = await db.transaction(async tx => {
    // Mutex por socio: serializa asignaciones, renovaciones y cobros para no
    // solapar periodos ni duplicar deuda pendiente.
    const [member] = await tx.select({ id: gymMembers.id, name: gymMembers.name }).from(gymMembers)
      .where(and(eq(gymMembers.id, memberId), eq(gymMembers.gymId, gymId), eq(gymMembers.status, 'active'))).for('update').limit(1)
    if (!member) throw new Error('No encontramos un socio activo con esos datos')
    const [[plan], [paused]] = await Promise.all([
      tx.select().from(membershipPlans).where(and(eq(membershipPlans.id, planId), eq(membershipPlans.gymId, gymId), eq(membershipPlans.isActive, true))).for('update').limit(1),
      tx.select({ id: memberMemberships.id }).from(memberMemberships).where(and(eq(memberMemberships.gymId, gymId), eq(memberMemberships.memberId, memberId), eq(memberMemberships.status, 'paused'))).limit(1),
    ])
    if (!plan) throw new Error('El plan no está disponible')
    if (paused) throw new Error('La membresía está congelada. Reactívala antes de asignar un nuevo plan.')
    await assertNoPendingDebt(tx, gymId, memberId)
    const [latest] = await tx.select({ endsOn: memberMemberships.endsOn }).from(memberMemberships)
      .where(and(eq(memberMemberships.gymId, gymId), eq(memberMemberships.memberId, memberId), eq(memberMemberships.status, 'active'), gte(memberMemberships.endsOn, today)))
      .orderBy(desc(memberMemberships.endsOn)).limit(1)
    const effectiveStart = renewalStartDate(latest?.endsOn ?? null, today, startsOn)
    const endsOn = membershipEndDate(effectiveStart, plan.durationDays)
    const assignmentId = randomUUID()
    const [created] = await tx.insert(memberMemberships).values({ id: assignmentId, gymId, userId, memberId: member.id, memberName: member.name, planId, startsOn: effectiveStart, endsOn }).returning()
    await tx.insert(gymAuditLogs).values({ id: randomUUID(), gymId, actorUserId: userId, action: 'membership.assigned', entityType: 'membership', entityId: assignmentId, metadata: { memberId, planId, requestedStart: startsOn, startsOn: effectiveStart, endsOn } })
    return created
  })
  revalidateMembershipViews()
  return assignment
}

export type RenewalResult = {
  membershipId: string | null
  paymentId: string | null
  planName: string
  startsOn: string
  endsOn: string
  previousEndsOn: string | null
  amount: number
  status: 'paid' | 'pending'
}

/**
 * Renueva la membresía de un socio y registra el cobro en una sola operación.
 *
 * Si el socio todavía tiene días vigentes, el nuevo periodo arranca al día
 * siguiente de su vencimiento para no perderlos. Si elige "pendiente", sólo se
 * crea la cuenta por cobrar; la membresía nace cuando se confirma el pago.
 */
export async function renewMembership(input: {
  memberId: string
  planId: string
  startsOn?: string
  method: PaymentMethod
  status: 'paid' | 'pending'
}): Promise<RenewalResult> {
  const { userId, gymId } = await requireGymContext('memberships.manage')
  const memberId = typeof input?.memberId === 'string' ? input.memberId : ''
  const planId = typeof input?.planId === 'string' ? input.planId : ''
  const requestedStart = typeof input?.startsOn === 'string' && input.startsOn ? input.startsOn : ''
  const status = input?.status === 'pending' ? 'pending' : input?.status === 'paid' ? 'paid' : null
  if (!ID_PATTERN.test(memberId) || !ID_PATTERN.test(planId)) throw new Error('Revisa los datos de la renovación')
  if (!methods.has(input.method) || !status) throw new Error('Revisa el método y el estado del cobro')
  if (requestedStart && !isValidIsoDate(requestedStart)) throw new Error('La fecha de inicio no es válida')

  const [profile] = await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
  const today = todayIn(profile?.timezone ?? 'America/Lima')

  const result = await db.transaction(async tx => {
    // Mutex por socio antes de leer deuda y última vigencia.
    const [member] = await tx.select({ id: gymMembers.id, name: gymMembers.name }).from(gymMembers)
      .where(and(eq(gymMembers.id, memberId), eq(gymMembers.gymId, gymId), eq(gymMembers.status, 'active'))).for('update').limit(1)
    if (!member) throw new Error('No encontramos un socio activo con esos datos')
    const [plan] = await tx.select().from(membershipPlans)
      .where(and(eq(membershipPlans.id, planId), eq(membershipPlans.gymId, gymId), eq(membershipPlans.isActive, true))).limit(1)
    if (!plan) throw new Error('El plan no está disponible')
    const [paused] = await tx.select({ id: memberMemberships.id }).from(memberMemberships)
      .where(and(eq(memberMemberships.gymId, gymId), eq(memberMemberships.memberId, memberId), eq(memberMemberships.status, 'paused'))).limit(1)
    if (paused) throw new Error('La membresía está congelada. Reactívala antes de renovar.')
    await assertNoPendingDebt(tx, gymId, memberId)
    const [latest] = await tx.select({ endsOn: memberMemberships.endsOn }).from(memberMemberships)
      .where(and(eq(memberMemberships.gymId, gymId), eq(memberMemberships.memberId, memberId), eq(memberMemberships.status, 'active'), gte(memberMemberships.endsOn, today)))
      .orderBy(desc(memberMemberships.endsOn)).limit(1)

    const startsOn = renewalStartDate(latest?.endsOn ?? null, today, requestedStart)
    const endsOn = membershipEndDate(startsOn, plan.durationDays)
    const amount = Math.round(Number(plan.price) * 100) / 100
    const now = new Date()
    const paymentId = randomUUID()
    let membershipId: string | null = null
    const finalStatus: 'paid' | 'pending' = amount > 0 ? status : 'paid'

    if (finalStatus === 'paid') {
      membershipId = randomUUID()
      await tx.insert(memberMemberships).values({
        id: membershipId, gymId, userId, memberId: member.id, memberName: member.name, planId: plan.id, startsOn, endsOn,
      })
    }
    if (amount > 0) {
      await tx.insert(payments).values({
        id: paymentId, gymId, userId, memberId: member.id, memberName: member.name, planId: plan.id,
        startsOn, membershipId, description: plan.name, amount,
        // El importe cobrado y su asignación son la fuente de verdad de caja y
        // reportes; sin ellos una renovación cobrada no aparecería como ingreso.
        amountPaid: finalStatus === 'paid' ? amount : 0,
        method: input.method,
        status: finalStatus, dueDate: finalStatus === 'pending' ? today : null,
        paidAt: finalStatus === 'paid' ? now : null,
        reference: `PUL-${paymentId.slice(0, 8).toUpperCase()}`,
        currency: 'PEN',
      })
      if (finalStatus === 'paid') {
        await tx.insert(paymentAllocations).values({
          id: randomUUID(), gymId, paymentId, amount, method: input.method,
          note: 'Renovación de membresía', createdByUserId: userId, createdAt: now,
        })
      }
    }
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'membership.renewed', entityType: 'membership', entityId: membershipId ?? paymentId,
      metadata: { memberId, planId, startsOn, endsOn, previousEndsOn: latest?.endsOn ?? null, status: finalStatus, amount },
    })
    return {
      membershipId,
      paymentId: amount > 0 ? paymentId : null,
      planName: plan.name,
      startsOn,
      endsOn,
      previousEndsOn: latest?.endsOn ?? null,
      amount,
      status: finalStatus,
    } satisfies RenewalResult
  })

  revalidateMembershipViews()
  return result
}

/** Congela una membresía vigente. Los días congelados se devuelven al reactivarla. */
export async function pauseMembership(id: string, pausedUntil?: string | null) {
  const { userId, gymId } = await requireGymContext('memberships.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Membresía inválida')
  const [profile] = await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
  const today = todayIn(profile?.timezone ?? 'America/Lima')
  const until = typeof pausedUntil === 'string' && pausedUntil ? pausedUntil : null
  if (until && (!isValidIsoDate(until) || until < today)) throw new Error('La fecha de retorno no es válida')

  const updated = await db.transaction(async tx => {
    const [membership] = await tx.select().from(memberMemberships)
      .where(and(eq(memberMemberships.id, id), eq(memberMemberships.gymId, gymId))).for('update').limit(1)
    if (!membership) throw new Error('Membresía no encontrada')
    if (membership.status !== 'active') throw new Error('Sólo puedes congelar una membresía activa')
    if (membership.endsOn < today) throw new Error('La membresía ya venció. Renueva antes de congelarla')
    const [result] = await tx.update(memberMemberships)
      .set({ status: 'paused', pausedOn: today, pausedUntil: until, updatedAt: new Date() })
      .where(and(eq(memberMemberships.id, id), eq(memberMemberships.gymId, gymId))).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'membership.paused', entityType: 'membership', entityId: id,
      metadata: { pausedOn: today, pausedUntil: until, endsOn: membership.endsOn },
    })
    return result
  })
  revalidateMembershipViews()
  return updated
}

/** Reactiva una membresía congelada y extiende el vencimiento por los días de pausa. */
export async function resumeMembership(id: string) {
  const { userId, gymId } = await requireGymContext('memberships.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Membresía inválida')
  const [profile] = await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
  const today = todayIn(profile?.timezone ?? 'America/Lima')

  const result = await db.transaction(async tx => {
    const [membership] = await tx.select().from(memberMemberships)
      .where(and(eq(memberMemberships.id, id), eq(memberMemberships.gymId, gymId))).for('update').limit(1)
    if (!membership) throw new Error('Membresía no encontrada')
    if (membership.status !== 'paused') throw new Error('Esta membresía no está congelada')
    const extendedDays = pausedDayCount(membership.pausedOn, today)
    const endsOn = extendMembershipEnd(membership.endsOn, extendedDays)
    const [updated] = await tx.update(memberMemberships)
      .set({ status: 'active', pausedOn: null, pausedUntil: null, endsOn, updatedAt: new Date() })
      .where(and(eq(memberMemberships.id, id), eq(memberMemberships.gymId, gymId))).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'membership.resumed', entityType: 'membership', entityId: id,
      metadata: { pausedOn: membership.pausedOn, extendedDays, previousEndsOn: membership.endsOn, endsOn },
    })
    return { ...updated, extendedDays }
  })
  revalidateMembershipViews()
  return result
}

/** Cancela una membresía activa o congelada conservando el historial. */
export async function cancelMembership(id: string, reason: string) {
  const { userId, gymId } = await requireGymContext('memberships.manage')
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Membresía inválida')
  const cleanReason = typeof reason === 'string' ? reason.trim() : ''
  if (cleanReason.length > 240) throw new Error('El motivo no puede superar los 240 caracteres')

  const updated = await db.transaction(async tx => {
    const [membership] = await tx.select().from(memberMemberships)
      .where(and(eq(memberMemberships.id, id), eq(memberMemberships.gymId, gymId))).for('update').limit(1)
    if (!membership) throw new Error('Membresía no encontrada')
    if (membership.status !== 'active' && membership.status !== 'paused') throw new Error('Esta membresía ya no se puede cancelar')
    const [result] = await tx.update(memberMemberships)
      .set({ status: 'cancelled', canceledAt: new Date(), cancelReason: cleanReason || null, pausedOn: null, pausedUntil: null, updatedAt: new Date() })
      .where(and(eq(memberMemberships.id, id), eq(memberMemberships.gymId, gymId))).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'membership.canceled', entityType: 'membership', entityId: id,
      metadata: { previousStatus: membership.status, reason: cleanReason || null, endsOn: membership.endsOn },
    })
    return result
  })
  revalidateMembershipViews()
  return updated
}
