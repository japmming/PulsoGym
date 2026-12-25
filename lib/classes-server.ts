import { and, eq, lt } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { classReservations, classSessions, gymAuditLogs } from '@/lib/db/schema'
import { WAITLIST_CLOSE_MINUTES } from '@/lib/class-credits'

/**
 * Cierra la lista de espera 1 hora antes de cada clase: las reservas que aún
 * estén en espera pasan a `expired` y dejan de ocupar lugar ni mostrarse.
 * Pensado para ejecutarse desde un cron protegido. El UPDATE condicional en
 * lote es idempotente y evita N+1 consultas y topes de filas.
 */
export async function expireClassWaitlist(now = new Date()) {
  const cutoff = new Date(now.getTime() + WAITLIST_CLOSE_MINUTES * 60_000)
  return db.transaction(async tx => {
    const expiredRows = await tx.update(classReservations)
      .set({ status: 'expired' })
      .from(classSessions)
      .where(and(
        eq(classReservations.status, 'waitlist'),
        eq(classSessions.id, classReservations.sessionId),
        eq(classSessions.gymId, classReservations.gymId),
        lt(classSessions.startsAt, cutoff),
      ))
      .returning({
        id: classReservations.id,
        gymId: classReservations.gymId,
        sessionId: classReservations.sessionId,
        memberName: classReservations.memberName,
      })
    if (expiredRows.length) {
      await tx.insert(gymAuditLogs).values(expiredRows.map(reservation => ({
        id: randomUUID(),
        gymId: reservation.gymId,
        actorUserId: 'cron',
        action: 'class.waitlist_expired',
        entityType: 'class_reservation',
        entityId: reservation.id,
        metadata: { sessionId: reservation.sessionId, memberName: reservation.memberName },
      })))
    }
    return { expired: expiredRows.length, evaluated: expiredRows.length }
  })
}
