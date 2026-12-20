'use server'

import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import { db } from '@/lib/db'
import { requireGymContext } from '@/lib/gym-context'
import { checkinRecords, classReservations, classSessions, gymMembers, gymProfiles, memberMemberships, membershipPlans } from '@/lib/db/schema'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery } from '@/lib/pagination'

function localDate(timeZone: string, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function normalizeName(value: string) {
  return value.trim().toLocaleLowerCase('es')
}

function daysBetween(from: string, to: string) {
  return Math.round((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86_400_000)
}

function nextBirthday(birthDate: string, today: string) {
  const [, month, day] = birthDate.split('-').map(Number)
  const year = Number(today.slice(0, 4))
  const candidateFor = (candidateYear: number) => {
    const candidateDate = new Date(Date.UTC(candidateYear, month - 1, day))
    if (candidateDate.getUTCMonth() !== month - 1 || candidateDate.getUTCDate() !== day) return `${candidateYear}-03-01`
    return `${candidateYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  const thisYear = candidateFor(year)
  return thisYear < today ? candidateFor(year + 1) : thisYear
}

export type CommunicationData = Awaited<ReturnType<typeof getCommunicationData>>
export type CommunicationTableQuery = TableQuery & { segment?: string | null }

const COMM_SORTS = ['name', 'urgency'] as const

function segmentItems(data: CommunicationData, segment: string) {
  if (segment === 'Sin acceso') return data.inactive
  if (segment === 'Sin membresía') return data.withoutMembership
  if (segment === 'Clases') return data.classReminders
  if (segment === 'Cumpleaños') return data.birthdays
  return data.endingSoon
}

/** Listado paginado por segmento para comunicaciones. */
export async function listCommunicationRecipients(query: CommunicationTableQuery = {}) {
  const data = await getCommunicationData()
  const parsed = normalizeTableQuery(query, COMM_SORTS)
  const segment = typeof query.segment === 'string' ? query.segment : 'Vencimientos'
  const search = parsed.search.toLocaleLowerCase('es')
  const items = segmentItems(data, segment).filter(item => !search || `${item.memberName} ${item.phone ?? ''}`.toLocaleLowerCase('es').includes(search))
  const sorted = [...items].sort(compareBy((item: any) => {
    if (parsed.sort === 'name') return item.memberName
    if ('daysLeft' in item) return item.daysLeft
    if ('daysSinceEnd' in item) return -item.daysSinceEnd
    if ('daysUntil' in item) return item.daysUntil
    if ('startsAt' in item) return item.startsAt
    return 0
  }, parsed.direction))
  return { ...sliceTable(sorted, parsed), data }
}

export async function getCommunicationData() {
  const { gymId } = await requireGymContext('communications.view')
  const [profile] = await db.select({ name: gymProfiles.name, timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
  const timezone = profile?.timezone ?? 'America/Lima'
  const today = localDate(timezone)
  const inSevenDays = localDate(timezone, new Date(Date.now() + 7 * 86_400_000))
  const cutoff = localDate(timezone, new Date(Date.now() - 30 * 86_400_000))
  const now = new Date()
  const inOneDay = new Date(now.getTime() + 24 * 60 * 60 * 1000)

  const [members, assignments, recentCheckins, sessions] = await Promise.all([
    db.select({ id: gymMembers.id, name: gymMembers.name, phone: gymMembers.phone, birthDate: gymMembers.birthDate, status: gymMembers.status })
      .from(gymMembers).where(eq(gymMembers.gymId, gymId)).limit(1000),
    db.select({ id: memberMemberships.id, memberId: memberMemberships.memberId, memberName: memberMemberships.memberName, endsOn: memberMemberships.endsOn, startsOn: memberMemberships.startsOn, status: memberMemberships.status, planName: membershipPlans.name })
      .from(memberMemberships)
      .leftJoin(membershipPlans, and(eq(membershipPlans.id, memberMemberships.planId), eq(membershipPlans.gymId, gymId)))
      .where(eq(memberMemberships.gymId, gymId))
      .orderBy(desc(memberMemberships.endsOn)).limit(5000),
    db.select({ membershipId: checkinRecords.membershipId, checkedAt: checkinRecords.checkedAt })
      .from(checkinRecords).where(and(eq(checkinRecords.gymId, gymId), gte(checkinRecords.localDate, cutoff))).orderBy(desc(checkinRecords.checkedAt)).limit(5000),
    db.select().from(classSessions).where(and(eq(classSessions.gymId, gymId), gte(classSessions.startsAt, now), lte(classSessions.startsAt, inOneDay))).orderBy(asc(classSessions.startsAt)).limit(100),
  ])

  const byId = new Map(members.map(member => [member.id, member]))
  const byName = new Map(members.map(member => [normalizeName(member.name), member]))
  const resolveMember = (item: { memberId: string | null; memberName: string }) =>
    (item.memberId ? byId.get(item.memberId) : undefined) ?? byName.get(normalizeName(item.memberName))
  const isCurrent = (item: typeof assignments[number]) => item.status === 'active' && item.startsOn <= today && item.endsOn >= today

  const birthdays = members.filter(member => member.status === 'active' && member.birthDate).map(member => {
    const birthdayOn = nextBirthday(member.birthDate!, today)
    return { id: member.id, memberName: member.name, phone: member.phone, birthdayOn, daysUntil: daysBetween(today, birthdayOn) }
  }).filter(item => item.daysUntil <= 10).sort((a, b) => a.daysUntil - b.daysUntil)

  const endingSoon = assignments.filter(item => item.status === 'active' && item.endsOn >= today && item.endsOn <= inSevenDays).map(item => {
    const member = resolveMember(item)
    return member && member.status === 'active' ? {
      id: member.id,
      memberName: member.name,
      phone: member.phone,
      planName: item.planName ?? 'Membresía',
      endsOn: item.endsOn,
      daysLeft: daysBetween(today, item.endsOn),
    } : null
  }).filter((item): item is NonNullable<typeof item> => item !== null).sort((a, b) => a.daysLeft - b.daysLeft)

  const membershipsByMember = new Map<string, typeof assignments>()
  for (const assignment of assignments) {
    const member = resolveMember(assignment)
    if (!member || member.status !== 'active') continue
    const memberAssignments = membershipsByMember.get(member.id) ?? []
    memberAssignments.push(assignment)
    membershipsByMember.set(member.id, memberAssignments)
  }

  const recentVisitMembershipIds = new Set(recentCheckins.map(checkin => checkin.membershipId))
  const activeMembers = new Map<string, { member: typeof members[number]; membershipIds: string[] }>()
  for (const assignment of assignments.filter(isCurrent)) {
    const member = resolveMember(assignment)
    if (!member || member.status !== 'active') continue
    const existing = activeMembers.get(member.id)
    if (existing) existing.membershipIds.push(assignment.id)
    else activeMembers.set(member.id, { member, membershipIds: [assignment.id] })
  }
  const inactive = [...activeMembers.values()].filter(item => !item.membershipIds.some(id => recentVisitMembershipIds.has(id))).map(item => ({
    id: item.member.id,
    memberName: item.member.name,
    phone: item.member.phone,
    lastVisit: null as string | null,
  }))

  const withoutMembership = [...membershipsByMember.entries()].flatMap(([memberId, memberAssignments]) => {
    if (memberAssignments.some(isCurrent)) return []
    const latest = memberAssignments[0]
    const member = byId.get(memberId)
    if (!member || latest.endsOn >= today) return []
    const daysSinceEnd = daysBetween(latest.endsOn, today)
    if (daysSinceEnd <= 30) return []
    return [{
      id: member.id,
      memberName: member.name,
      phone: member.phone,
      planName: latest.planName ?? 'Membresía',
      endsOn: latest.endsOn,
      daysSinceEnd,
    }]
  }).sort((a, b) => b.daysSinceEnd - a.daysSinceEnd)

  const reservations = sessions.length ? await db.select().from(classReservations)
    .where(and(eq(classReservations.gymId, gymId), inArray(classReservations.sessionId, sessions.map(session => session.id)), eq(classReservations.status, 'booked')))
    .orderBy(asc(classReservations.createdAt)).limit(1000) : []
  const sessionsById = new Map(sessions.map(session => [session.id, session]))
  const classReminders = reservations.map(reservation => {
    const session = sessionsById.get(reservation.sessionId)
    const member = byName.get(normalizeName(reservation.memberName))
    return session && member && member.status === 'active' ? {
      id: reservation.id,
      memberName: member.name,
      phone: member.phone,
      className: session.name,
      coach: session.coach,
      startsAt: session.startsAt.toISOString(),
      category: session.category,
    } : null
  }).filter((item): item is NonNullable<typeof item> => item !== null)

  return { gymName: profile?.name ?? 'tu gimnasio', endingSoon, classReminders, inactive, withoutMembership, birthdays }
}
