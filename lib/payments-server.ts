import { and, eq, isNotNull, lt } from 'drizzle-orm'
import { db } from '@/lib/db'
import { gymProfiles, payments } from '@/lib/db/schema'
import { dateInTimezone } from '@/lib/dashboard-analytics'

/**
 * Pasa a vencido los cobros pendientes cuya fecha límite ya pasó.
 *
 * Se calcula el día con la zona horaria de cada gimnasio para no adelantar el
 * vencimiento a quienes están en otra región. Se ejecuta al abrir finanzas y
 * desde el cron de facturación; es idempotente.
 */
export async function sweepOverduePayments(gymId?: string): Promise<{ updated: number }> {
  const profiles = gymId
    ? await db.select({ id: gymProfiles.id, timezone: gymProfiles.timezone }).from(gymProfiles)
      .where(eq(gymProfiles.id, gymId)).limit(1)
    : await db.select({ id: gymProfiles.id, timezone: gymProfiles.timezone }).from(gymProfiles)

  let updated = 0
  for (const profile of profiles) {
    const today = dateInTimezone(new Date(), profile.timezone)
    const rows = await db.update(payments)
      .set({ status: 'overdue', updatedAt: new Date() })
      .where(and(
        eq(payments.gymId, profile.id),
        eq(payments.status, 'pending'),
        isNotNull(payments.dueDate),
        lt(payments.dueDate, today),
      ))
      .returning({ id: payments.id })
    updated += rows.length
  }
  return { updated }
}
