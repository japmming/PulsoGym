import { and, asc, eq, lt } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { classReservations, classSessions, gymAuditLogs } from '@/lib/db/schema'
import { WAITLIST_CLOSE_MINUTES } from '@/lib/class-credits'

/**
 * Cierra la lista de espera 1 hora antes de cada clase: las reservas que aún
 * estén en espera pasan a `expired` y dejan de ocupar lugar ni mostrarse.
 * Pensado para ejecutarse desde un cron protegido.
 */
export async function expireClassWaitlist(now = new Date()) {
  const cutoff = new Date(now.getTime() + WAITLIST_CLOSE_MINUTES * 60_000)
  const pending = await db.select({
    id: classReservations.id,
    gymId: classReservations.gymId,
    sessionId: classReservations.sessionId,
    memberName: classReservations.memberName,
    startsAt: classSessions.startsAt,
  })
    .from(classReservations)
    .innerJoin(classSessions, and(
      eq(classSessions.id, classReservations.sessionId),
      eq(classSessions.gymId, classReservations.gymId),
    ))
    .where(and(
      eq(classReservations.status, 'waitlist'),
      lt(classSessions.startsAt, cutoff),
    ))
    .orderBy(asc(classSessions.startsAt))
    .limit(1000)

  let expired = 0
  for (const reservation of pending) {
    const [updated] = await db.update(classReservations)
      .set({ status: 'expired' })
      .where(and(
        eq(classReservations.id, reservation.id),
        eq(classReservations.gymId, reservation.gymId),
        eq(classReservations.status, 'waitlist'),
      ))
      .returning({ id: classReservations.id })
    if (!updated) continue
    expired += 1
    await db.insert(gymAuditLogs).values({
      id: randomUUID(),
      gymId: reservation.gymId,
      actorUserId: 'cron',
      action: 'class.waitlist_expired',
      entityType: 'class_reservation',
      entityId: reservation.id,
      metadata: { sessionId: reservation.sessionId, memberName: reservation.memberName },
    })
  }
  return { expired, evaluated: pending.length }
}
