'use server'

import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm'
import { createHash, randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import {
  checkinRecords,
  classReservations,
  classSessions,
  gymAuditLogs,
  gymMembers,
  memberMemberships,
  memberPortalCodes,
  memberPortalLinks,
  membershipPlans,
  payments,
} from '@/lib/db/schema'
import { getPortalAccess, getPortalSession, requirePortalAccess, todayIn } from '@/lib/member-portal'
import { assertWithinRateLimit } from '@/lib/rate-limit'
import { PORTAL_ACTIVATION_MAX_ATTEMPTS, RATE_LIMIT_WINDOW_MS } from '@/lib/rate-limit-core'
import {
  daysBetweenIsoDates,
  membershipPortalStatus,
  membershipProgress,
  normalizePortalCode,
  type PortalMembershipStatus,
} from '@/lib/portal'
import { remainingBalance } from '@/lib/payment-cycle'
import { chargeClassCredit, refundClassCredit } from '@/lib/class-credits-server'

export type PortalPayment = {
  id: string
  description: string
  amount: number
  amountPaid: number
  balance: number
  currency: string
  method: string
  status: string
  dueDate: string | null
  paidAt: string | null
  reference: string | null
  createdAt: string
}

export type PortalSession = {
  id: string
  name: string
  coach: string
  startsAt: string
  durationMinutes: number
  capacity: number
  category: string
  bookedCount: number
  availableSpots: number
  reservation: { id: string; status: 'booked' | 'waitlist' | 'attended' } | null
}

export type PortalDashboard = {
  member: {
    id: string
    name: string
    email: string | null
    phone: string | null
    birthDate: string | null
    status: string
  }
  gym: {
    name: string
    currency: string
    timezone: string
    address: string | null
    phone: string | null
    openingHours: { weekdays: string; weekends: string }
  }
  membership: {
    id: string
    planName: string
    planDescription: string
    startsOn: string
    endsOn: string
    status: PortalMembershipStatus
    progress: number
    daysLeft: number
  } | null
  canBookClasses: boolean
  payments: PortalPayment[]
  checkins: { id: string; localDate: string; checkedAt: string }[]
  sessions: PortalSession[]
}

function hashPortalCode(code: string) {
  return createHash('sha256').update(code).digest('hex')
}

function normalizeMemberName(value: string) {
  return value.trim().toLocaleLowerCase('es')
}

function isUniqueViolation(error: unknown): boolean {
  let current = error
  while (current && typeof current === 'object') {
    if ('code' in current && current.code === '23505') return true
    current = 'cause' in current ? current.cause : null
  }
  return false
}

/**
 * Vincula la cuenta que tiene la sesión con el perfil de socio usando un
 * código de un solo uso. La operación es idempotente para el mismo usuario.
 */
export async function activatePortalCode(rawCode: unknown) {
  const session = await getPortalSession()
  if (!session?.user) throw new Error('Inicia sesión con tu cuenta para activar tu acceso')

  const code = normalizePortalCode(rawCode)
  if (!code) throw new Error('El código no tiene el formato correcto. Revísalo e inténtalo de nuevo.')

  const userId = session.user.id
  await assertWithinRateLimit(
    'portal-activate',
    userId,
    PORTAL_ACTIVATION_MAX_ATTEMPTS,
    RATE_LIMIT_WINDOW_MS,
    'Demasiados intentos de activación. Espera unos minutos antes de volver a intentarlo.',
  )
  const codeHash = hashPortalCode(code)

  try {
    await db.transaction(async tx => {
      const [invite] = await tx.select().from(memberPortalCodes)
        .where(eq(memberPortalCodes.codeHash, codeHash)).limit(1).for('update')

      if (!invite) throw new Error('No encontramos ese código. Pide uno nuevo al gimnasio.')
      if (invite.revokedAt) throw new Error('El gimnasio revocó este código. Pide uno nuevo en recepción.')
      if (invite.expiresAt.getTime() < Date.now()) throw new Error('Este código venció. Pide uno nuevo en recepción.')

      const [member] = await tx.select({ id: gymMembers.id, name: gymMembers.name, status: gymMembers.status })
        .from(gymMembers)
        .where(and(eq(gymMembers.id, invite.memberId), eq(gymMembers.gymId, invite.gymId))).limit(1)
      if (!member) throw new Error('El perfil de socio ya no existe. Contacta con el gimnasio.')
      if (member.status !== 'active') throw new Error('Tu perfil está inactivo. Contacta con recepción para reactivarlo.')

      if (invite.usedAt) {
        if (invite.usedByUserId === userId) {
          const [activeLink] = await tx.select({ id: memberPortalLinks.id }).from(memberPortalLinks)
            .where(and(
              eq(memberPortalLinks.memberId, member.id),
              eq(memberPortalLinks.userId, userId),
              isNull(memberPortalLinks.revokedAt),
            )).limit(1)
          if (activeLink) return
        }
        throw new Error('Este código ya fue utilizado. Pide uno nuevo en recepción.')
      }

      const [linkForMember] = await tx.select().from(memberPortalLinks)
        .where(eq(memberPortalLinks.memberId, member.id)).limit(1).for('update')

      if (linkForMember && !linkForMember.revokedAt && linkForMember.userId !== userId) {
        throw new Error('Este perfil ya está vinculado a otra cuenta. Pide al gimnasio que revoque el acceso.')
      }

      const [linkForUser] = await tx.select().from(memberPortalLinks)
        .where(and(
          eq(memberPortalLinks.gymId, invite.gymId),
          eq(memberPortalLinks.userId, userId),
        )).limit(1).for('update')

      if (linkForUser && linkForUser.memberId !== member.id) {
        throw new Error('Esta cuenta ya está vinculada a otro socio de este gimnasio.')
      }

      if (linkForMember) {
        await tx.update(memberPortalLinks).set({ userId, revokedAt: null, lastSeenAt: new Date() })
          .where(eq(memberPortalLinks.id, linkForMember.id))
      } else {
        await tx.insert(memberPortalLinks).values({
          id: randomUUID(),
          gymId: invite.gymId,
          memberId: member.id,
          userId,
          lastSeenAt: new Date(),
        })
      }

      await tx.update(memberPortalCodes).set({ usedAt: new Date(), usedByUserId: userId })
        .where(eq(memberPortalCodes.id, invite.id))

      await tx.insert(gymAuditLogs).values({
        id: randomUUID(),
        gymId: invite.gymId,
        actorUserId: userId,
        action: 'portal.activated',
        entityType: 'member',
        entityId: member.id,
        metadata: { codeId: invite.id },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new Error('Esta cuenta ya está vinculada a otro socio de este gimnasio.')
    throw error
  }

  revalidatePath('/portal')
  revalidatePath('/socios')
  revalidatePath('/comunicaciones')
  return { ok: true as const }
}

/** Datos que ve el socio: membresía, pagos, visitas y clases disponibles. */
export async function getPortalDashboard(): Promise<PortalDashboard> {
  const access = await requirePortalAccess()
  const today = todayIn(access.gym.timezone)
  const nameKey = normalizeMemberName(access.member.name)

  const [assignments, paymentRows, sessions] = await Promise.all([
    db.select({
      id: memberMemberships.id,
      planName: membershipPlans.name,
      planDescription: membershipPlans.description,
      startsOn: memberMemberships.startsOn,
      endsOn: memberMemberships.endsOn,
      status: memberMemberships.status,
      createdAt: memberMemberships.createdAt,
    })
      .from(memberMemberships)
      .innerJoin(membershipPlans, and(
        eq(membershipPlans.id, memberMemberships.planId),
        eq(membershipPlans.gymId, access.gymId),
      ))
      .where(and(
        eq(memberMemberships.gymId, access.gymId),
        eq(memberMemberships.memberId, access.memberId),
      ))
      .orderBy(desc(memberMemberships.createdAt))
      .limit(20),
    db.select({
      id: payments.id,
      description: payments.description,
      amount: payments.amount,
      amountPaid: payments.amountPaid,
      currency: payments.currency,
      method: payments.method,
      status: payments.status,
      dueDate: payments.dueDate,
      paidAt: payments.paidAt,
      reference: payments.reference,
      createdAt: payments.createdAt,
    })
      .from(payments)
      .where(and(
        eq(payments.gymId, access.gymId),
        or(
          eq(payments.memberId, access.memberId),
          and(
            isNull(payments.memberId),
            sql`lower(trim(${payments.memberName})) = ${nameKey}`,
          ),
        ),
      ))
      .orderBy(desc(payments.createdAt))
      .limit(40),
    (async () => {
      const now = new Date()
      const until = new Date(now)
      until.setDate(until.getDate() + 15)
      return db.select().from(classSessions)
        .where(and(
          eq(classSessions.gymId, access.gymId),
          gte(classSessions.startsAt, now),
          lt(classSessions.startsAt, until),
        ))
        .orderBy(asc(classSessions.startsAt))
        .limit(80)
    })(),
  ])

  const statuses = assignments.map(assignment => membershipPortalStatus(assignment, today))
  const selectedIndex = (() => {
    const active = statuses.indexOf('active')
    if (active >= 0) return active
    const upcoming = statuses.indexOf('upcoming')
    if (upcoming >= 0) return upcoming
    return 0
  })()
  const selected = assignments[selectedIndex]
  const selectedStatus = statuses[selectedIndex]

  const membershipIds = assignments.map(assignment => assignment.id)
  const checkinRows = membershipIds.length
    ? await db.select({
      id: checkinRecords.id,
      localDate: checkinRecords.localDate,
      checkedAt: checkinRecords.checkedAt,
    })
      .from(checkinRecords)
      .where(and(
        eq(checkinRecords.gymId, access.gymId),
        inArray(checkinRecords.membershipId, membershipIds),
      ))
      .orderBy(desc(checkinRecords.checkedAt))
      .limit(12)
    : []

  const reservations = sessions.length
    ? await db.select().from(classReservations)
      .where(and(
        eq(classReservations.gymId, access.gymId),
        inArray(classReservations.sessionId, sessions.map(session => session.id)),
      ))
      .orderBy(asc(classReservations.createdAt))
    : []

  const sessionList: PortalSession[] = sessions.map(session => {
    const sessionReservations = reservations.filter(reservation => reservation.sessionId === session.id)
    const bookedCount = sessionReservations.filter(reservation => reservation.status === 'booked' || reservation.status === 'attended').length
    const own = sessionReservations.find(reservation =>
      reservation.memberId === access.memberId
      || (reservation.memberId === null && normalizeMemberName(reservation.memberName) === nameKey),
    )
    const reservation = own && (own.status === 'booked' || own.status === 'waitlist' || own.status === 'attended')
      ? { id: own.id, status: own.status as 'booked' | 'waitlist' | 'attended' }
      : null
    return {
      id: session.id,
      name: session.name,
      coach: session.coach,
      startsAt: session.startsAt.toISOString(),
      durationMinutes: session.durationMinutes,
      capacity: session.capacity,
      category: session.category,
      bookedCount,
      availableSpots: Math.max(0, session.capacity - bookedCount),
      reservation,
    }
  })

  const canBookClasses = access.member.status === 'active'
    && Boolean(selected && selectedStatus === 'active')

  return {
    member: access.member,
    gym: access.gym,
    membership: selected ? {
      id: selected.id,
      planName: selected.planName,
      planDescription: selected.planDescription,
      startsOn: selected.startsOn,
      endsOn: selected.endsOn,
      status: selectedStatus,
      progress: membershipProgress(selected.startsOn, selected.endsOn, today),
      daysLeft: Math.max(0, daysBetweenIsoDates(today, selected.endsOn)),
    } : null,
    canBookClasses,
    payments: paymentRows.map(row => ({
      ...row,
      currency: row.currency.trim(),
      balance: remainingBalance(row.amount, row.amountPaid),
      paidAt: row.paidAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
    checkins: checkinRows.map(row => ({
      ...row,
      checkedAt: row.checkedAt.toISOString(),
    })),
    sessions: sessionList,
  }
}

/** El socio sólo puede actualizar sus datos de contacto, no su plan ni estado. */
export async function updatePortalProfile(input: { phone: string; birthDate: string; email: string }) {
  const access = await requirePortalAccess()
  const phone = typeof input?.phone === 'string' ? input.phone.trim() : ''
  const birthDate = typeof input?.birthDate === 'string' ? input.birthDate.trim() : ''
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
  if (phone && (!/^\+?[\d\s().-]{10,22}$/.test(phone) || phone.replace(/\D/g, '').length < 10 || phone.replace(/\D/g, '').length > 15)) throw new Error('Ingresa un teléfono válido con código de país.')
  if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(Date.parse(`${birthDate}T12:00:00Z`)) || new Date(`${birthDate}T12:00:00Z`).toISOString().slice(0, 10) !== birthDate || birthDate > todayIn('UTC'))) throw new Error('Ingresa una fecha de nacimiento válida.')
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Ingresa un correo electrónico válido.')

  const [updated] = await db.update(gymMembers)
    .set({ phone: phone || null, birthDate: birthDate || null, email: email || null, updatedAt: new Date() })
    .where(and(eq(gymMembers.id, access.memberId), eq(gymMembers.gymId, access.gymId)))
    .returning({ id: gymMembers.id })
  if (!updated) throw new Error('No encontramos tu perfil de socio.')

  await db.insert(gymAuditLogs).values({
    id: randomUUID(),
    gymId: access.gymId,
    actorUserId: access.user.id,
    action: 'portal.profile_updated',
    entityType: 'member',
    entityId: access.memberId,
    metadata: { hasPhone: Boolean(phone), hasBirthDate: Boolean(birthDate), hasEmail: Boolean(email) },
  })

  revalidatePath('/portal')
  revalidatePath('/socios')
  revalidatePath('/comunicaciones')
  return { ok: true as const }
}

/** Reserva una clase desde el portal, dejando la identidad del socio registrada. */
export async function reservePortalClass(sessionId: string) {
  const access = await requirePortalAccess()
  if (typeof sessionId !== 'string' || !/^[\da-f-]{36}$/i.test(sessionId)) throw new Error('Clase inválida')
  if (access.member.status !== 'active') throw new Error('Tu perfil está inactivo. Contacta con recepción.')

  const today = todayIn(access.gym.timezone)
  const [current] = await db.select({ id: memberMemberships.id }).from(memberMemberships)
    .where(and(
      eq(memberMemberships.gymId, access.gymId),
      eq(memberMemberships.memberId, access.memberId),
      eq(memberMemberships.status, 'active'),
      lte(memberMemberships.startsOn, today),
      gte(memberMemberships.endsOn, today),
    )).limit(1)
  if (!current) throw new Error('No tienes una membresía vigente para reservar clases.')

  const nameKey = normalizeMemberName(access.member.name)
  const reservation = await db.transaction(async tx => {
    const [session] = await tx.select().from(classSessions)
      .where(and(eq(classSessions.id, sessionId), eq(classSessions.gymId, access.gymId)))
      .limit(1).for('update')
    if (!session) throw new Error('Clase no encontrada')
    if (session.startsAt.getTime() <= Date.now()) throw new Error('Esta clase ya comenzó o terminó.')

    const [existing] = await tx.select({ id: classReservations.id }).from(classReservations)
      .where(and(
        eq(classReservations.gymId, access.gymId),
        eq(classReservations.sessionId, sessionId),
        or(
          eq(classReservations.memberId, access.memberId),
          and(
            isNull(classReservations.memberId),
            sql`lower(${classReservations.memberName}) = ${nameKey}`,
          ),
        ),
      )).limit(1)
    if (existing) throw new Error('Ya tienes una reserva para esta clase.')

    const [bookedCount] = await tx.select({ value: count() }).from(classReservations)
      .where(and(
        eq(classReservations.gymId, access.gymId),
        eq(classReservations.sessionId, sessionId),
        sql`${classReservations.status} IN ('booked', 'attended')`,
      ))
    const status = Number(bookedCount.value) < session.capacity ? 'booked' : 'waitlist'
    let creditsCharged = false
    if (status === 'booked') {
      const charge = await chargeClassCredit(tx, access.gymId, access.memberId, today)
      if (!charge.ok) {
        throw new Error(charge.reason === 'no-membership'
          ? 'No tienes una membresía vigente para reservar clases.'
          : 'No tienes créditos de clase disponibles para confirmar tu lugar.')
      }
      creditsCharged = true
    }
    const reservationId = randomUUID()
    const [created] = await tx.insert(classReservations).values({
      id: reservationId,
      gymId: access.gymId,
      userId: access.user.id,
      sessionId,
      memberId: access.memberId,
      memberName: access.member.name,
      status,
      creditsCharged,
    }).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(),
      gymId: access.gymId,
      actorUserId: access.user.id,
      action: 'class.reservation_created',
      entityType: 'class_reservation',
      entityId: reservationId,
      metadata: { sessionId, status, source: 'portal' },
    })
    return created
  })

  revalidatePath('/portal')
  revalidatePath('/clases')
  revalidatePath('/comunicaciones')
  revalidatePath('/resumen')
  return { id: reservation.id, status: reservation.status }
}

/** Cancela una reserva propia mientras la clase no haya comenzado. */
export async function cancelPortalReservation(reservationId: string) {
  const access = await requirePortalAccess()
  if (typeof reservationId !== 'string' || !/^[\da-f-]{36}$/i.test(reservationId)) throw new Error('Reserva inválida')

  const nameKey = normalizeMemberName(access.member.name)
  await db.transaction(async tx => {
    const [reservation] = await tx.select().from(classReservations)
      .where(and(
        eq(classReservations.id, reservationId),
        eq(classReservations.gymId, access.gymId),
      )).limit(1).for('update')
    if (!reservation) throw new Error('No encontramos esta reserva.')
    const isOwn = reservation.memberId === access.memberId
      || (reservation.memberId === null && normalizeMemberName(reservation.memberName) === nameKey)
    if (!isOwn) throw new Error('No puedes cancelar una reserva de otro socio.')
    if (reservation.status !== 'booked' && reservation.status !== 'waitlist') {
      throw new Error('Esta reserva ya no se puede cancelar.')
    }

    const [session] = await tx.select({ startsAt: classSessions.startsAt }).from(classSessions)
      .where(and(eq(classSessions.id, reservation.sessionId), eq(classSessions.gymId, access.gymId)))
      .limit(1)
    if (!session) throw new Error('La clase ya no existe.')
    if (session.startsAt.getTime() <= Date.now()) throw new Error('La clase ya comenzó; no se puede cancelar.')

    let creditRefunded = false
    if (reservation.creditsCharged) {
      creditRefunded = await refundClassCredit(tx, access.gymId, access.memberId, todayIn(access.gym.timezone))
    }
    await tx.delete(classReservations).where(eq(classReservations.id, reservation.id))
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(),
      gymId: access.gymId,
      actorUserId: access.user.id,
      action: 'class.reservation_cancelled',
      entityType: 'class_reservation',
      entityId: reservation.id,
      metadata: { sessionId: reservation.sessionId, source: 'portal', creditRefunded },
    })
  })

  revalidatePath('/portal')
  revalidatePath('/clases')
  revalidatePath('/comunicaciones')
  revalidatePath('/resumen')
  return { ok: true as const }
}

export async function getPortalPreview() {
  return getPortalAccess()
}
