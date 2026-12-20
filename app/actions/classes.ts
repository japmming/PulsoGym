'use server'

import { and, asc, count, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { requireGymContext } from '@/lib/gym-context'
import { classReservations, classSessions, gymAuditLogs, gymMembers, gymProfiles, memberMemberships, membershipPlans } from '@/lib/db/schema'
import { creditsRemaining, noClassCreditMessage, waitlistClosed } from '@/lib/class-credits'
import { whatsappHref } from '@/lib/whatsapp'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery, type TableResult } from '@/lib/pagination'

function revalidateClassViews() {
  revalidatePath('/resumen')
  revalidatePath('/clases')
  revalidatePath('/comunicaciones')
  revalidatePath('/portal')
}

export type ClassScheduleSession = Awaited<ReturnType<typeof getClassSchedule>>[number]
export type ClassTableQuery = TableQuery & { date?: string | null }

const CLASS_SORTS = ['startsAt', 'name', 'coach'] as const

/** Horario paginado en servidor para el día seleccionado. */
export async function listClassSessions(query: ClassTableQuery = {}): Promise<TableResult<ClassScheduleSession>> {
  const sessions = await getClassSchedule()
  const parsed = normalizeTableQuery(query, CLASS_SORTS)
  const date = typeof query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : ''
  const search = parsed.search.toLocaleLowerCase('es')
  const filtered = sessions.filter(session => {
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(session.startsAt)
    return (!date || local === date) && (!search || `${session.name} ${session.coach}`.toLocaleLowerCase('es').includes(search))
  })
  const sorted = [...filtered].sort(compareBy(session => {
    if (parsed.sort === 'name') return session.name
    if (parsed.sort === 'coach') return session.coach
    return session.startsAt.getTime()
  }, parsed.direction))
  return sliceTable(sorted, parsed)
}

export async function getClassSchedule() {
  const { gymId } = await requireGymContext('classes.view')
  const now = new Date()
  const from = new Date(now)
  from.setDate(from.getDate() - 7)
  const until = new Date(now)
  until.setDate(until.getDate() + 15)
  const sessions = await db.select().from(classSessions).where(and(eq(classSessions.gymId, gymId), gte(classSessions.startsAt, from), lt(classSessions.startsAt, until))).orderBy(asc(classSessions.startsAt))
  const reservations = sessions.length
    ? await db.select().from(classReservations).where(and(eq(classReservations.gymId, gymId), inArray(classReservations.sessionId, sessions.map((session) => session.id)))).orderBy(asc(classReservations.createdAt))
    : []
  return sessions.map((session) => {
    const sessionReservations = reservations.filter((reservation) => reservation.sessionId === session.id)
    return {
      ...session,
      attendees: sessionReservations.filter((reservation) => reservation.status !== 'waitlist').map((reservation) => ({ id: reservation.id, name: reservation.memberName, attended: reservation.status === 'attended' })),
      waitlist: sessionReservations.filter((reservation) => reservation.status === 'waitlist').map((reservation) => ({ id: reservation.id, name: reservation.memberName })),
    }
  })
}

export async function createClassSession(input: { name: string; coach: string; date: string; time: string; durationMinutes: number; capacity: number; category: string }) {
  const { userId, gymId } = await requireGymContext('classes.manage')
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  const coach = typeof input?.coach === 'string' ? input.coach.trim() : ''
  const date = typeof input?.date === 'string' ? input.date : ''
  const time = typeof input?.time === 'string' ? input.time : ''
  const durationMinutes = Number(input?.durationMinutes)
  const capacity = Number(input?.capacity)
  const category = typeof input?.category === 'string' ? input.category : ''
  if (!name || name.length > 100 || !coach || coach.length > 100 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Revisa los datos de la clase')
  if (!Number.isInteger(durationMinutes) || durationMinutes < 10 || durationMinutes > 240 || !Number.isInteger(capacity) || capacity < 1 || capacity > 100) throw new Error('Duración o aforo inválidos')
  if (!['FUERZA', 'PILATES', 'CARDIO', 'BIENESTAR'].includes(category)) throw new Error('Disciplina inválida')
  const startsAt = new Date(`${date}T${time}:00-05:00`)
  if (Number.isNaN(startsAt.getTime())) throw new Error('Fecha inválida')
  const sessionId = randomUUID()
  const created = await db.transaction(async tx => {
    const [session] = await tx.insert(classSessions).values({ id: sessionId, gymId, userId, name, coach, startsAt, durationMinutes, capacity, category }).returning()
    await tx.insert(gymAuditLogs).values({ id: randomUUID(), gymId, actorUserId: userId, action: 'class.created', entityType: 'class_session', entityId: sessionId, metadata: { category, capacity, durationMinutes } })
    return session
  })
  revalidateClassViews()
  return created
}

export async function reserveClass(sessionId: string, memberNameInput: string) {
  const { userId, gymId } = await requireGymContext('classes.manage')
  const memberName = typeof memberNameInput === 'string' ? memberNameInput.trim() : ''
  if (typeof sessionId !== 'string' || !/^[\da-f-]{36}$/i.test(sessionId) || !memberName || memberName.length > 120) throw new Error('Revisa los datos de la reserva')
  const result = await db.transaction(async (tx) => {
    const [session] = await tx.select().from(classSessions).where(and(eq(classSessions.id, sessionId), eq(classSessions.gymId, gymId))).limit(1).for('update')
    if (!session) throw new Error('Clase no encontrada')
    const [existing] = await tx.select().from(classReservations).where(and(eq(classReservations.gymId, gymId), eq(classReservations.sessionId, sessionId), sql`lower(${classReservations.memberName}) = lower(${memberName})`)).limit(1)
    if (existing) throw new Error('Este socio ya tiene una reserva para la clase')
    const [bookedCount] = await tx.select({ value: count() }).from(classReservations).where(and(eq(classReservations.gymId, gymId), eq(classReservations.sessionId, sessionId), sql`${classReservations.status} IN ('booked', 'attended')`))
    const status = Number(bookedCount.value) < session.capacity ? 'booked' : 'waitlist'
    const reservationId = randomUUID()
    const [reservation] = await tx.insert(classReservations).values({ id: reservationId, gymId, userId, sessionId, memberName, status }).returning()
    await tx.insert(gymAuditLogs).values({ id: randomUUID(), gymId, actorUserId: userId, action: 'class.reservation_created', entityType: 'class_reservation', entityId: reservationId, metadata: { sessionId, status } })
    return reservation
  })
  revalidateClassViews()
  return result
}

export async function markClassAttendance(reservationId: string) {
  const { userId, gymId } = await requireGymContext('classes.manage')
  if (typeof reservationId !== 'string' || !/^[\da-f-]{36}$/i.test(reservationId)) throw new Error('Reserva inválida')
  const reservation = await db.transaction(async tx => {
    const [updated] = await tx.update(classReservations).set({ status: 'attended' }).where(and(eq(classReservations.id, reservationId), eq(classReservations.gymId, gymId), eq(classReservations.status, 'booked'))).returning()
    if (!updated) throw new Error('Reserva no encontrada o ya marcada')
    await tx.insert(gymAuditLogs).values({ id: randomUUID(), gymId, actorUserId: userId, action: 'class.attendance_marked', entityType: 'class_reservation', entityId: reservationId, metadata: {} })
    return updated
  })
  revalidateClassViews()
  return reservation
}

export type PromoteWaitlistResult =
  | { status: 'promoted'; reservationId: string; memberName: string; creditsRemaining: number | null }
  | { status: 'no-credits'; reservationId: string; memberName: string; message: string; href: string; creditsAllowed: number; creditsUsed: number }

/**
 * Promueve un socio de la lista de espera y descuenta un crédito de su
 * membresía vigente. Si no tiene créditos, no confirma el lugar y devuelve un
 * aviso listo para WhatsApp (el operador decide enviarlo).
 */
export async function promoteClassWaitlist(reservationId: string): Promise<PromoteWaitlistResult> {
  const { userId, gymId } = await requireGymContext('classes.manage')
  if (typeof reservationId !== 'string' || !/^[\da-f-]{36}$/i.test(reservationId)) throw new Error('Reserva inválida')

  const result = await db.transaction(async (tx) => {
    const [reservation] = await tx.select().from(classReservations)
      .where(and(eq(classReservations.id, reservationId), eq(classReservations.gymId, gymId), eq(classReservations.status, 'waitlist'))).limit(1)
    if (!reservation) throw new Error('Socio no encontrado en la lista de espera')
    const [session] = await tx.select().from(classSessions)
      .where(and(eq(classSessions.id, reservation.sessionId), eq(classSessions.gymId, gymId))).limit(1).for('update')
    if (!session) throw new Error('Clase no encontrada')
    if (waitlistClosed(session.startsAt)) throw new Error('La lista de espera ya está cerrada para esta clase')
    const [bookedCount] = await tx.select({ value: count() }).from(classReservations)
      .where(and(eq(classReservations.gymId, gymId), eq(classReservations.sessionId, session.id), sql`${classReservations.status} IN ('booked', 'attended')`))
    if (Number(bookedCount.value) >= session.capacity) throw new Error('La clase no tiene lugares disponibles')

    const [profile] = await tx.select({ name: gymProfiles.name, timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: profile?.timezone ?? 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    let creditsAllowed: number | null = null
    let creditsUsed = 0
    let phone: string | null = null

    if (reservation.memberId) {
      const [member] = await tx.select({ phone: gymMembers.phone }).from(gymMembers)
        .where(and(eq(gymMembers.id, reservation.memberId), eq(gymMembers.gymId, gymId))).limit(1)
      phone = member?.phone ?? null
      const [activeMembership] = await tx.select({
        id: memberMemberships.id,
        creditsUsed: memberMemberships.creditsUsed,
        classCredits: membershipPlans.classCredits,
      })
        .from(memberMemberships)
        .innerJoin(membershipPlans, and(eq(membershipPlans.id, memberMemberships.planId), eq(membershipPlans.gymId, gymId)))
        .where(and(
          eq(memberMemberships.gymId, gymId),
          eq(memberMemberships.memberId, reservation.memberId),
          eq(memberMemberships.status, 'active'),
          sql`${memberMemberships.endsOn} >= ${today}`,
        ))
        .orderBy(desc(memberMemberships.endsOn)).limit(1)

      if (!activeMembership) {
        const message = `Hola ${reservation.memberName}! Quedaste en lista de espera para ${session.name}, pero no encontramos una membresía activa para confirmar tu lugar. Escríbenos para regularizarla.`
        return {
          outcome: 'no-credits' as const,
          reservationId: reservation.id,
          memberName: reservation.memberName,
          message,
          href: whatsappHref(phone, message),
          creditsAllowed: 0,
          creditsUsed: 0,
        }
      }

      creditsAllowed = activeMembership.classCredits
      creditsUsed = activeMembership.creditsUsed
      if (creditsRemaining(creditsAllowed, creditsUsed) === 0) {
        const message = noClassCreditMessage({ name: reservation.memberName, gymName: profile?.name, className: session.name, coach: session.coach })
        return {
          outcome: 'no-credits' as const,
          reservationId: reservation.id,
          memberName: reservation.memberName,
          message,
          href: whatsappHref(phone, message),
          creditsAllowed: Number(creditsAllowed ?? 0),
          creditsUsed,
        }
      }

      await tx.update(memberMemberships)
        .set({ creditsUsed: creditsUsed + 1, updatedAt: new Date() })
        .where(and(eq(memberMemberships.id, activeMembership.id), eq(memberMemberships.gymId, gymId)))
    }

    const [promoted] = await tx.update(classReservations).set({ status: 'booked' })
      .where(and(eq(classReservations.id, reservation.id), eq(classReservations.gymId, gymId), eq(classReservations.status, 'waitlist'))).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'class.waitlist_promoted', entityType: 'class_reservation', entityId: reservation.id,
      metadata: { sessionId: session.id, creditsCharged: reservation.memberId ? 1 : 0 },
    })
    return {
      outcome: 'promoted' as const,
      reservationId: promoted.id,
      memberName: promoted.memberName,
      creditsRemaining: reservation.memberId ? creditsRemaining(creditsAllowed, creditsUsed + 1) : null,
    }
  })

  revalidateClassViews()
  if (result.outcome === 'promoted') {
    return { status: 'promoted', reservationId: result.reservationId, memberName: result.memberName, creditsRemaining: result.creditsRemaining }
  }
  return { status: 'no-credits', reservationId: result.reservationId, memberName: result.memberName, message: result.message, href: result.href, creditsAllowed: result.creditsAllowed, creditsUsed: result.creditsUsed }
}
