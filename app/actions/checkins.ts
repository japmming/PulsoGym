'use server'

import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { requireGymContext } from '@/lib/gym-context'
import { checkinRecords, gymAuditLogs, gymMembers, memberMemberships, membershipPlans, payments } from '@/lib/db/schema'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery, type TableResult } from '@/lib/pagination'

export type CheckinMember = {
  id: string
  name: string
  planName: string
  startsOn: string
  endsOn: string
  status: 'active' | 'expired' | 'upcoming' | 'paused' | 'cancelled' | 'inactive'
  hasPendingPayment: boolean
}

export type CheckinRecord = {
  id: string
  membershipId: string
  memberName: string
  checkedAt: string
  localDate: string
}


function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

/**
 * Estado de acceso para recepción. Distingue una membresía congelada o
 * cancelada de una realmente vencida: antes todas se mostraban como "Vencida".
 */
function accessState(
  item: { status: string; memberStatus: string | null; startsOn: string; endsOn: string },
  today: string,
): CheckinMember['status'] {
  if (item.memberStatus === 'inactive') return 'inactive'
  if (item.status === 'cancelled') return 'cancelled'
  if (item.status === 'paused' || item.status === 'frozen') return 'paused'
  if (item.status !== 'active' || item.endsOn < today) return 'expired'
  if (item.startsOn > today) return 'upcoming'
  return 'active'
}

function revalidateCheckinViews() {
  revalidatePath('/resumen')
  revalidatePath('/check-in')
  revalidatePath('/socios')
  revalidatePath('/comunicaciones')
  revalidatePath('/portal')
}

export async function getCheckinData() {
  const access = await requireGymContext('checkins.operate')
  const { gymId } = access
  const [assignments, unpaid, records] = await Promise.all([
    db.select({ id: memberMemberships.id, memberId: memberMemberships.memberId, name: memberMemberships.memberName, startsOn: memberMemberships.startsOn, endsOn: memberMemberships.endsOn, status: memberMemberships.status, planName: membershipPlans.name, memberStatus: gymMembers.status })
      .from(memberMemberships)
      .innerJoin(membershipPlans, and(eq(membershipPlans.id, memberMemberships.planId), eq(membershipPlans.gymId, gymId)))
      .leftJoin(gymMembers, and(eq(gymMembers.id, memberMemberships.memberId), eq(gymMembers.gymId, gymId)))
      .where(eq(memberMemberships.gymId, gymId))
      .orderBy(desc(memberMemberships.createdAt)),
    db.select({ memberId: payments.memberId, memberName: payments.memberName })
      .from(payments)
      .where(and(eq(payments.gymId, gymId), inArray(payments.status, ['pending', 'overdue']))),
    db.select().from(checkinRecords).where(eq(checkinRecords.gymId, gymId)).orderBy(desc(checkinRecords.checkedAt)).limit(20),
  ])
  const today = todayIn(access.gym.timezone)
  const pendingIds = new Set(unpaid.map(item => item.memberId).filter((value): value is string => Boolean(value)))
  // Fallback a nombre normalizado únicamente para pagos legados sin memberId.
  const pendingLegacyNames = new Set(unpaid.filter(item => !item.memberId).map(item => item.memberName.trim().toLocaleLowerCase()))
  const members: CheckinMember[] = assignments.map(item => ({
    id: item.id,
    name: item.name,
    planName: item.planName,
    startsOn: item.startsOn,
    endsOn: item.endsOn,
    status: accessState(item, today),
    hasPendingPayment: item.memberId
      ? pendingIds.has(item.memberId)
      : pendingLegacyNames.has(item.name.trim().toLocaleLowerCase()),
  }))
  return { members, records: records.map(row => ({ ...row, checkedAt: row.checkedAt.toISOString() })) satisfies CheckinRecord[], timeZone: access.gym.timezone }
}

const ROSTER_SORTS = ['name', 'status', 'endsOn'] as const
const RECENT_SORTS = ['checkedAt', 'memberName'] as const
export type CheckinRosterQuery = TableQuery & { status?: string | null }

/** Padrón de socios para recepción, paginado en servidor. */
export async function listCheckinMembers(query: CheckinRosterQuery = {}): Promise<TableResult<CheckinMember>> {
  const { members } = await getCheckinData()
  const parsed = normalizeTableQuery(query, ROSTER_SORTS)
  const search = parsed.search.toLocaleLowerCase('es')
  const status = typeof query.status === 'string' && query.status !== 'Todos' ? query.status : ''
  const filtered = members.filter(member => {
    const matchesSearch = !search || `${member.name} ${member.planName}`.toLocaleLowerCase('es').includes(search)
    return matchesSearch && (!status || member.status === status)
  })
  const sorted = [...filtered].sort(compareBy(member => {
    if (parsed.sort === 'name') return member.name
    if (parsed.sort === 'status') return member.status
    if (parsed.sort === 'endsOn') return member.endsOn
    return member.name
  }, parsed.direction))
  return sliceTable(sorted, parsed)
}

/** Actividad de entrada paginada en servidor. */
export async function listCheckinRecords(query: TableQuery = {}): Promise<TableResult<CheckinRecord>> {
  const { gymId } = await requireGymContext('checkins.operate')
  const parsed = normalizeTableQuery(query, RECENT_SORTS)
  const rows = await db.select().from(checkinRecords)
    .where(eq(checkinRecords.gymId, gymId))
    .orderBy(desc(checkinRecords.checkedAt))
  const search = parsed.search.toLocaleLowerCase('es')
  const filtered = rows.filter(row => !search || row.memberName.toLocaleLowerCase('es').includes(search))
  const records: CheckinRecord[] = filtered.map(row => ({ ...row, checkedAt: row.checkedAt.toISOString() }))
  const sorted = records.sort(compareBy(record => {
    if (parsed.sort === 'memberName') return record.memberName
    return record.checkedAt
  }, parsed.direction))
  return sliceTable(sorted, parsed)
}

export async function recordCheckin(membershipId: string): Promise<CheckinRecord> {
  const { userId, gymId, gym } = await requireGymContext('checkins.operate')
  if (typeof membershipId !== 'string' || !/^[\da-f-]{36}$/i.test(membershipId)) throw new Error('El código QR no es válido')
  const today = todayIn(gym.timezone)
  const record = await db.transaction(async tx => {
    const [membership] = await tx.select().from(memberMemberships)
      .where(and(eq(memberMemberships.id, membershipId), eq(memberMemberships.gymId, gymId)))
      .limit(1).for('update')
    if (!membership) throw new Error('No encontramos una membresía asociada a este código')
    if (membership.memberId) {
      const [member] = await tx.select({ status: gymMembers.status }).from(gymMembers)
        .where(and(eq(gymMembers.id, membership.memberId), eq(gymMembers.gymId, gymId))).limit(1)
      if (!member || member.status !== 'active') throw new Error('El perfil del socio está inactivo. Contacta con recepción.')
    }
    if (membership.status !== 'active' || membership.endsOn < today || membership.startsOn > today) {
      throw new Error(membership.startsOn > today ? 'La membresía aún no está vigente' : 'La membresía está vencida o pausada')
    }
    const [plan] = await tx.select({ name: membershipPlans.name }).from(membershipPlans)
      .where(and(eq(membershipPlans.id, membership.planId), eq(membershipPlans.gymId, gymId))).limit(1)
    if (!plan) throw new Error('El plan asociado ya no está disponible')
    // La deuda se verifica por memberId; el nombre normalizado se usa sólo para
    // pagos legados sin vínculo de socio, evitando bloqueos entre homónimos.
    const unpaid = await tx.select({ id: payments.id }).from(payments)
      .where(and(
        eq(payments.gymId, gymId),
        inArray(payments.status, ['pending', 'overdue']),
        membership.memberId
          ? eq(payments.memberId, membership.memberId)
          : and(sql`${payments.memberId} is null`, sql`lower(trim(${payments.memberName})) = ${membership.memberName.trim().toLocaleLowerCase()}`),
      )).limit(1)
    if (unpaid.length) throw new Error('El socio tiene un pago pendiente. Revisa su cuenta antes de autorizar el ingreso.')
    const [existing] = await tx.select({ id: checkinRecords.id }).from(checkinRecords).where(and(
      eq(checkinRecords.gymId, gymId), eq(checkinRecords.membershipId, membershipId), eq(checkinRecords.localDate, today),
    )).limit(1)
    if (existing) throw new Error('Este socio ya registró su entrada hoy')
    const [record] = await tx.insert(checkinRecords).values({
      id: randomUUID(), gymId, userId, membershipId, memberName: membership.memberName, localDate: today,
    }).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'checkin.recorded', entityType: 'membership', entityId: membershipId,
      metadata: { localDate: today },
    })
    return { ...record, checkedAt: record.checkedAt.toISOString() }
  })
  revalidateCheckinViews()
  return record
}
