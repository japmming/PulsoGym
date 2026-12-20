'use server'

import { and, count, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { checkinRecords, gymMembers } from '@/lib/db/schema'
import { requireGymContext } from '@/lib/gym-context'
import { hasPermission } from '@/lib/permissions'

/** Contadores ligeros que alimentan la barra lateral en todas las rutas. */
export async function getNavigationSummary() {
  const access = await requireGymContext('dashboard.view')
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: access.gym.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())

  const [memberRows, checkinRows] = await Promise.all([
    hasPermission(access.permissions, 'members.view')
      ? db.select({ value: count() }).from(gymMembers).where(eq(gymMembers.gymId, access.gymId))
      : Promise.resolve([{ value: 0 }]),
    hasPermission(access.permissions, 'checkins.operate')
      ? db.select({ value: count() }).from(checkinRecords).where(and(
          eq(checkinRecords.gymId, access.gymId),
          eq(checkinRecords.localDate, today),
        ))
      : Promise.resolve([{ value: 0 }]),
  ])

  return {
    memberCount: Number(memberRows[0]?.value ?? 0),
    attendanceToday: Number(checkinRows[0]?.value ?? 0),
  }
}
