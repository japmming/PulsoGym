'use server'

import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { assertGymLimit, assertGymOperational } from '@/lib/billing-server'
import { requireGymContext } from '@/lib/gym-context'
import { checkinRecords, gymAuditLogs, gymMembers, gymProfiles, memberMemberships, memberPortalCodes, memberPortalLinks, membershipPlans } from '@/lib/db/schema'
import { memberColor, memberInitials } from '@/lib/member-display'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery, type TableResult } from '@/lib/pagination'

export type MemberPortalState = {
  status: 'none' | 'pending' | 'active' | 'expired'
  expiresAt: string | null
}

export type GymMemberRecord = {
  id: string
  name: string
  documentNumber: string | null
  phone: string | null
  birthDate: string | null
  email: string | null
  plan: string
  expiresOn: string | null
  status: 'Activo' | 'Congelado' | 'Vencido' | 'Inactivo'
  isEnabled: boolean
  initials: string
  color: string
  lastVisit: string
  portal: MemberPortalState
}

function normalizeName(value: string) {
  return value.trim().toLocaleLowerCase('es')
}

function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function revalidateMemberViews() {
  revalidatePath('/resumen')
  revalidatePath('/socios')
  revalidatePath('/planes')
  revalidatePath('/finanzas')
  revalidatePath('/comunicaciones')
  revalidatePath('/check-in')
  revalidatePath('/suscripcion')
}

function isUniqueViolation(error: unknown): boolean {
  let current = error
  while (current && typeof current === 'object') {
    if ('code' in current && current.code === '23505') return true
    current = 'cause' in current ? current.cause : null
  }
  return false
}

async function loadGymMembers(): Promise<GymMemberRecord[]> {
  const { gymId } = await requireGymContext('members.view')
  const [profiles, assignments, checkins, profile, portalCodes, portalLinks] = await Promise.all([
    db.select().from(gymMembers).where(eq(gymMembers.gymId, gymId)).orderBy(desc(gymMembers.createdAt)),
    db.select({ id: memberMemberships.id, memberId: memberMemberships.memberId, memberName: memberMemberships.memberName, planName: membershipPlans.name, startsOn: memberMemberships.startsOn, endsOn: memberMemberships.endsOn, status: memberMemberships.status })
      .from(memberMemberships)
      .leftJoin(membershipPlans, and(eq(membershipPlans.id, memberMemberships.planId), eq(membershipPlans.gymId, gymId)))
      .where(eq(memberMemberships.gymId, gymId))
      .orderBy(desc(memberMemberships.createdAt)),
    db.select({ membershipId: checkinRecords.membershipId, checkedAt: checkinRecords.checkedAt, localDate: checkinRecords.localDate, memberName: checkinRecords.memberName })
      .from(checkinRecords)
      .where(and(
        eq(checkinRecords.gymId, gymId),
        gte(checkinRecords.localDate, new Date(Date.now() - 95 * 86_400_000).toISOString().slice(0, 10)),
      ))
      .orderBy(desc(checkinRecords.checkedAt)),
    db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1),
    db.select({ memberId: memberPortalCodes.memberId, expiresAt: memberPortalCodes.expiresAt, usedAt: memberPortalCodes.usedAt })
      .from(memberPortalCodes)
      .where(and(eq(memberPortalCodes.gymId, gymId), isNull(memberPortalCodes.revokedAt), isNull(memberPortalCodes.usedAt)))
      .orderBy(desc(memberPortalCodes.createdAt)),
    db.select({ memberId: memberPortalLinks.memberId }).from(memberPortalLinks)
      .where(and(eq(memberPortalLinks.gymId, gymId), isNull(memberPortalLinks.revokedAt))),
  ])

  const timeZone = profile[0]?.timezone ?? 'America/Lima'
  const today = todayIn(timeZone)
  const assignmentByMemberId = new Map<string, typeof assignments[number]>()
  const legacyAssignmentByName = new Map<string, typeof assignments[number]>()
  for (const assignment of assignments) {
    if (assignment.memberId) {
      const current = assignmentByMemberId.get(assignment.memberId)
      const isCurrent = assignment.status === 'active' && assignment.startsOn <= today && assignment.endsOn >= today
      const currentIsValid = current?.status === 'active' && current.startsOn <= today && current.endsOn >= today
      if (!current || (isCurrent && !currentIsValid)) assignmentByMemberId.set(assignment.memberId, assignment)
    }
    if (!assignment.memberId && !legacyAssignmentByName.has(normalizeName(assignment.memberName))) legacyAssignmentByName.set(normalizeName(assignment.memberName), assignment)
  }

  const lastVisitByMembership = new Map<string, string>()
  const lastVisitByName = new Map<string, string>()
  const timeFormatter = new Intl.DateTimeFormat('es', { timeZone, hour: '2-digit', minute: '2-digit' })
  const dateFormatter = new Intl.DateTimeFormat('es', { timeZone, day: '2-digit', month: 'short' })
  for (const checkin of checkins) {
    const label = checkin.localDate === today
      ? `Hoy, ${timeFormatter.format(checkin.checkedAt)}`
      : dateFormatter.format(checkin.checkedAt)
    if (!lastVisitByMembership.has(checkin.membershipId)) lastVisitByMembership.set(checkin.membershipId, label)
    if (!lastVisitByName.has(normalizeName(checkin.memberName))) lastVisitByName.set(normalizeName(checkin.memberName), label)
  }

  const linkedMembers = new Set(portalLinks.map(link => link.memberId))
  const pendingCodeByMember = new Map<string, typeof portalCodes[number]>()
  for (const code of portalCodes) {
    if (!pendingCodeByMember.has(code.memberId)) pendingCodeByMember.set(code.memberId, code)
  }

  return profiles.map(member => {
    const assignment = assignmentByMemberId.get(member.id) ?? legacyAssignmentByName.get(normalizeName(member.name))
    const isEnabled = member.status === 'active'
    const status: GymMemberRecord['status'] = !isEnabled ? 'Inactivo' : assignment?.status === 'paused' ? 'Congelado' : !assignment || assignment.status !== 'active' || assignment.endsOn < today || assignment.startsOn > today ? 'Vencido' : 'Activo'
    const pendingCode = pendingCodeByMember.get(member.id)
    const portal: MemberPortalState = linkedMembers.has(member.id)
      ? { status: 'active', expiresAt: null }
      : pendingCode
        ? { status: pendingCode.expiresAt.getTime() < Date.now() ? 'expired' : 'pending', expiresAt: pendingCode.expiresAt.toISOString() }
        : { status: 'none', expiresAt: null }
    return {
      id: member.id,
      name: member.name,
      documentNumber: member.documentNumber,
      phone: member.phone,
      birthDate: member.birthDate,
      email: member.email,
      plan: assignment?.planName ?? 'Sin membresía',
      expiresOn: assignment?.endsOn ?? null,
      status,
      isEnabled,
      initials: memberInitials(member.name),
      color: memberColor(member.name),
      lastVisit: assignment ? lastVisitByMembership.get(assignment.id) ?? lastVisitByName.get(normalizeName(member.name)) ?? 'Sin visitas' : 'Sin visitas',
      portal,
    }
  })
}

export async function getGymMembers(): Promise<GymMemberRecord[]> {
  return loadGymMembers()
}

export type MemberCounts = { total: number; active: number; expired: number }

/** Agregados del directorio: se calculan en servidor, separados de la página. */
export async function getMemberCounts(): Promise<MemberCounts> {
  const members = await loadGymMembers()
  return {
    total: members.length,
    active: members.filter(member => member.status === 'Activo').length,
    expired: members.filter(member => member.status === 'Vencido').length,
  }
}

const MEMBER_SORTS = ['name', 'createdAt', 'status'] as const

export type MemberTableQuery = TableQuery & { status?: string | null }

/** Directorio paginado en servidor: búsqueda, estado, orden y tamaño de página. */
export async function listGymMembers(query: MemberTableQuery = {}): Promise<TableResult<GymMemberRecord>> {
  const parsed = normalizeTableQuery(query, MEMBER_SORTS)
  const members = await loadGymMembers()
  const search = parsed.search.toLocaleLowerCase('es')
  const status = typeof query.status === 'string' && query.status !== 'Todos' ? query.status : ''
  const filtered = members.filter(member => {
    const matchesSearch = !search
      || `${member.name} ${member.documentNumber ?? ''} ${member.plan}`.toLocaleLowerCase('es').includes(search)
    return matchesSearch && (!status || member.status === status)
  })
  const order = new Map(members.map((member, index) => [member.id, index]))
  const sorted = [...filtered].sort(compareBy(member => {
    if (parsed.sort === 'name') return member.name
    if (parsed.sort === 'status') return member.status
    return order.get(member.id) ?? 0
  }, parsed.direction))
  return sliceTable(sorted, parsed)
}

export type MemberSummary = {
  total: number
  recent: Array<Pick<GymMemberRecord, 'id' | 'name' | 'plan' | 'status' | 'expiresOn' | 'initials' | 'color'>>
}

/**
 * Resumen ligero para la portada: no expone documentos, teléfonos ni correos
 * y evita cargar el directorio completo cuando sólo se muestran cuatro socios.
 */
export async function getMemberSummary(): Promise<MemberSummary> {
  const { gymId } = await requireGymContext('members.view')
  const [profile, countRows, recent] = await Promise.all([
    db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1),
    db.select({ count: sql<number>`count(*)::int` }).from(gymMembers).where(eq(gymMembers.gymId, gymId)),
    db.select({ id: gymMembers.id, name: gymMembers.name, status: gymMembers.status })
      .from(gymMembers)
      .where(eq(gymMembers.gymId, gymId))
      .orderBy(desc(gymMembers.createdAt))
      .limit(4),
  ])

  const today = todayIn(profile[0]?.timezone ?? 'America/Lima')
  const recentIds = recent.map(member => member.id)
  const assignments = recentIds.length
    ? await db.select({
        memberId: memberMemberships.memberId,
        memberName: memberMemberships.memberName,
        planName: membershipPlans.name,
        startsOn: memberMemberships.startsOn,
        endsOn: memberMemberships.endsOn,
        status: memberMemberships.status,
      })
        .from(memberMemberships)
        .leftJoin(membershipPlans, and(eq(membershipPlans.id, memberMemberships.planId), eq(membershipPlans.gymId, gymId)))
        .where(and(eq(memberMemberships.gymId, gymId), inArray(memberMemberships.memberId, recentIds)))
        .orderBy(desc(memberMemberships.createdAt))
    : []

  const assignmentByMember = new Map<string, typeof assignments[number]>()
  const assignmentByName = new Map<string, typeof assignments[number]>()
  for (const assignment of assignments) {
    if (assignment.memberId && !assignmentByMember.has(assignment.memberId)) assignmentByMember.set(assignment.memberId, assignment)
    if (!assignment.memberId) assignmentByName.set(normalizeName(assignment.memberName), assignment)
  }

  return {
    total: Number(countRows[0]?.count ?? 0),
    recent: recent.map(member => {
      const assignment = assignmentByMember.get(member.id) ?? assignmentByName.get(normalizeName(member.name))
      const isEnabled = member.status === 'active'
      const status: GymMemberRecord['status'] = !isEnabled
        ? 'Inactivo'
        : assignment?.status === 'paused'
          ? 'Congelado'
          : !assignment || assignment.status !== 'active' || assignment.endsOn < today || assignment.startsOn > today
            ? 'Vencido'
            : 'Activo'
      return {
        id: member.id,
        name: member.name,
        plan: assignment?.planName ?? 'Sin membresía',
        status,
        expiresOn: assignment?.endsOn ?? null,
        initials: memberInitials(member.name),
        color: memberColor(member.name),
      }
    }),
  }
}

export async function createGymMember(input: { name: string; documentNumber: string; phone: string; birthDate: string; email: string; planId: string }) {
  const { userId, gymId } = await requireGymContext('members.manage')
  const name = typeof input?.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : ''
  const rawDocument = typeof input?.documentNumber === 'string' ? input.documentNumber.trim() : ''
  const documentNumber = rawDocument ? rawDocument.replace(/\D/g, '') : null
  const planId = typeof input?.planId === 'string' ? input.planId : ''
  const phone = typeof input?.phone === 'string' ? input.phone.trim() : ''
  const birthDate = typeof input?.birthDate === 'string' ? input.birthDate.trim() : ''
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
  if (phone && (!/^\+?[\d\s().-]{10,22}$/.test(phone) || phone.replace(/\D/g, '').length < 10 || phone.replace(/\D/g, '').length > 15)) throw new Error('Ingresa un teléfono válido con código de país.')
  if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(Date.parse(`${birthDate}T12:00:00Z`)) || new Date(`${birthDate}T12:00:00Z`).toISOString().slice(0, 10) !== birthDate || birthDate > todayIn('UTC'))) throw new Error('Ingresa una fecha de nacimiento válida.')
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Ingresa un correo electrónico válido.')
  if (name.length < 2 || name.length > 120) throw new Error('El nombre debe tener entre 2 y 120 caracteres.')
  if (documentNumber && !/^\d{6,12}$/.test(documentNumber)) throw new Error('El documento debe tener entre 6 y 12 dígitos.')
  if (!/^[\da-f-]{36}$/i.test(planId)) throw new Error('Selecciona un plan válido.')

  const [plan] = await db.select().from(membershipPlans).where(and(eq(membershipPlans.id, planId), eq(membershipPlans.gymId, gymId), eq(membershipPlans.isActive, true))).limit(1)
  if (!plan) throw new Error('El plan seleccionado no está disponible.')
  await assertGymOperational(gymId)
  await assertGymLimit(gymId, 'members')
  const [profile] = await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
  const startsOn = todayIn(profile?.timezone ?? 'America/Lima')
  const end = new Date(`${startsOn}T12:00:00Z`)
  end.setUTCDate(end.getUTCDate() + plan.durationDays - 1)
  const memberId = randomUUID()
  const membershipId = randomUUID()

  try {
    await db.transaction(async tx => {
      await tx.insert(gymMembers).values({ id: memberId, gymId, userId, name, documentNumber, phone: phone || null, birthDate: birthDate || null, email: email || null })
      await tx.insert(memberMemberships).values({ id: membershipId, gymId, userId, memberId, memberName: name, planId, startsOn, endsOn: end.toISOString().slice(0, 10) })
      await tx.insert(gymAuditLogs).values({
        id: randomUUID(), gymId, actorUserId: userId, action: 'member.created', entityType: 'member', entityId: memberId,
        metadata: { membershipId, planId },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new Error('Ya existe un socio registrado con ese documento.')
    }
    throw new Error('No se pudo guardar el socio. Inténtalo de nuevo.')
  }

  revalidateMemberViews()
  return { id: memberId }
}

export async function toggleGymMember(id: string) {
  const { userId, gymId } = await requireGymContext('members.manage')
  if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id)) throw new Error('Socio inválido.')
  const [member] = await db.select({ status: gymMembers.status }).from(gymMembers)
    .where(and(eq(gymMembers.id, id), eq(gymMembers.gymId, gymId))).limit(1)
  if (!member) throw new Error('No encontramos este socio.')
  const nextStatus = member.status === 'active' ? 'inactive' : 'active'
  await db.transaction(async tx => {
    await tx.update(gymMembers).set({ status: nextStatus, updatedAt: new Date() })
      .where(and(eq(gymMembers.id, id), eq(gymMembers.gymId, gymId)))
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'member.status_changed', entityType: 'member', entityId: id,
      metadata: { previousStatus: member.status, nextStatus },
    })
  })
  revalidateMemberViews()
}

export async function updateGymMemberPhone(id: string, input: string) {
  const { userId, gymId } = await requireGymContext('members.manage')
  const phone = typeof input === 'string' ? input.trim() : ''
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Socio inválido.')
  if (phone && (!/^\+?[\d\s().-]{10,22}$/.test(phone) || phone.replace(/\D/g, '').length < 10 || phone.replace(/\D/g, '').length > 15)) throw new Error('Ingresa un teléfono válido con código de país.')
  const [updated] = await db.update(gymMembers).set({ phone: phone || null, updatedAt: new Date() })
    .where(and(eq(gymMembers.id, id), eq(gymMembers.gymId, gymId))).returning({ id: gymMembers.id })
  if (!updated) throw new Error('No encontramos este socio.')
  await db.insert(gymAuditLogs).values({
    id: randomUUID(), gymId, actorUserId: userId, action: 'member.phone_updated', entityType: 'member', entityId: id,
    metadata: { hasPhone: Boolean(phone) },
  })
  revalidateMemberViews()
}

export async function updateGymMemberProfile(id: string, input: { phone: string; birthDate: string; email: string }) {
  const { userId, gymId } = await requireGymContext('members.manage')
  const phone = typeof input?.phone === 'string' ? input.phone.trim() : ''
  const birthDate = typeof input?.birthDate === 'string' ? input.birthDate.trim() : ''
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Socio inválido.')
  if (phone && (!/^\+?[\d\s().-]{10,22}$/.test(phone) || phone.replace(/\D/g, '').length < 10 || phone.replace(/\D/g, '').length > 15)) throw new Error('Ingresa un teléfono válido con código de país.')
  if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(Date.parse(`${birthDate}T12:00:00Z`)) || new Date(`${birthDate}T12:00:00Z`).toISOString().slice(0, 10) !== birthDate || birthDate > todayIn('UTC'))) throw new Error('Ingresa una fecha de nacimiento válida.')
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Ingresa un correo electrónico válido.')
  const [updated] = await db.update(gymMembers).set({ phone: phone || null, birthDate: birthDate || null, email: email || null, updatedAt: new Date() })
    .where(and(eq(gymMembers.id, id), eq(gymMembers.gymId, gymId))).returning({ id: gymMembers.id })
  if (!updated) throw new Error('No encontramos este socio.')
  await db.insert(gymAuditLogs).values({
    id: randomUUID(), gymId, actorUserId: userId, action: 'member.contact_updated', entityType: 'member', entityId: id,
    metadata: { hasPhone: Boolean(phone), hasBirthDate: Boolean(birthDate), hasEmail: Boolean(email) },
  })
  revalidateMemberViews()
}
