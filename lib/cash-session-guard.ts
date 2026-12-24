/** Protección contra anulaciones que alterarían un turno de caja ya cerrado. */

import { and, eq, gte, lte } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cashSessions } from '@/lib/db/schema'

type QueryRunner = Pick<typeof db, 'select'>

export async function assertNotInClosedCashSession(
  tx: QueryRunner,
  gymId: string,
  movementAt: Date,
  label = 'movimiento',
) {
  const [closed] = await tx.select({
    id: cashSessions.id,
    businessDate: cashSessions.businessDate,
    shiftNumber: cashSessions.shiftNumber,
  }).from(cashSessions)
    .where(and(
      eq(cashSessions.gymId, gymId),
      eq(cashSessions.status, 'closed'),
      lte(cashSessions.openedAt, movementAt),
      gte(cashSessions.closedAt, movementAt),
    ))
    .limit(1)
  if (closed) {
    throw new Error(`No se puede anular: este ${label} pertenece al turno ${closed.shiftNumber} del ${closed.businessDate}, que ya está cerrado.`)
  }
}
