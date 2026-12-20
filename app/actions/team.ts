'use server'

import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { assertGymLimit, assertGymOperational } from '@/lib/billing-server'
import { gymAuditLogs, gymMemberships, user } from '@/lib/db/schema'
import { requireGymContext } from '@/lib/gym-context'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery, type TableResult } from '@/lib/pagination'
import {
  ADMIN_ONLY_PERMISSIONS,
  normalizePermissionOverrides,
  resolvePermissions,
  type Permission,
} from '@/lib/permissions'

export type TeamMemberRecord = {
  id: string
  userId: string
  name: string
  email: string
  role: 'gym_admin' | 'staff'
  isActive: boolean
  permissions: Permission[]
  hasCustomPermissions: boolean
  isSelf: boolean
  createdAt: string
}

const editableRoles = new Set<'gym_admin' | 'staff'>(['gym_admin', 'staff'])

function revalidateTeamViews() {
  revalidatePath('/resumen')
  revalidatePath('/equipo')
  revalidatePath('/suscripcion')
}

/** Lista el equipo del gimnasio con sus accesos efectivos. */
export async function getTeamData(): Promise<TeamMemberRecord[]> {
  const access = await requireGymContext('team.manage')

  const rows = await db
    .select({
      id: gymMemberships.id,
      userId: gymMemberships.userId,
      role: gymMemberships.role,
      isActive: gymMemberships.isActive,
      overrides: gymMemberships.permissions,
      createdAt: gymMemberships.createdAt,
      name: user.name,
      email: user.email,
    })
    .from(gymMemberships)
    .innerJoin(user, eq(user.id, gymMemberships.userId))
    .where(and(
      eq(gymMemberships.gymId, access.gymId),
      inArray(gymMemberships.role, ['gym_admin', 'staff']),
    ))
    .orderBy(asc(gymMemberships.createdAt))

  return rows.map(row => {
    const role = row.role as 'gym_admin' | 'staff'
    return {
      id: row.id,
      userId: row.userId,
      name: row.name,
      email: row.email,
      role,
      isActive: row.isActive,
      permissions: resolvePermissions(role, row.overrides),
      hasCustomPermissions: Array.isArray(row.overrides),
      isSelf: row.userId === access.userId,
      createdAt: row.createdAt.toISOString(),
    }
  })
}

export type TeamCounts = { total: number; admins: number; staff: number }
export type TeamTableQuery = TableQuery & { role?: string | null }

const TEAM_SORTS = ['createdAt', 'name', 'role'] as const

/** Equipo paginado en servidor con búsqueda por nombre/correo y filtro de rol. */
export async function listTeamMembers(query: TeamTableQuery = {}): Promise<TableResult<TeamMemberRecord>> {
  const members = await getTeamData()
  const parsed = normalizeTableQuery(query, TEAM_SORTS)
  const search = parsed.search.toLocaleLowerCase('es')
  const role = typeof query.role === 'string' && query.role !== 'Todos' ? query.role : ''
  const filtered = members.filter(member => {
    const matchesSearch = !search || `${member.name} ${member.email}`.toLocaleLowerCase('es').includes(search)
    return matchesSearch && (!role || member.role === role)
  })
  const sorted = [...filtered].sort(compareBy(member => {
    if (parsed.sort === 'name') return member.name
    if (parsed.sort === 'role') return member.role
    return member.createdAt
  }, parsed.direction))
  return sliceTable(sorted, parsed)
}

/** Agregados del equipo, separados de la página devuelta al cliente. */
export async function getTeamCounts(): Promise<TeamCounts> {
  const members = await getTeamData()
  return {
    total: members.length,
    admins: members.filter(member => member.isActive && member.role === 'gym_admin').length,
    staff: members.filter(member => member.isActive && member.role === 'staff').length,
  }
}

/**
 * Agrega a una persona que ya tiene cuenta en Pulso. Se evita crear cuentas
 * desde el panel para no inventar contraseñas ni saltar la verificación de
 * correo de Better Auth.
 */
export async function addTeamMemberByEmail(input: { email: string }) {
  const access = await requireGymContext('team.manage')
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''

  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Ingresa un correo electrónico válido.')
  }
  if (email === access.user.email.trim().toLowerCase()) {
    throw new Error('Ya formas parte de este gimnasio.')
  }

  const [account] = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(sql`lower(${user.email}) = ${email}`)
    .limit(1)

  if (!account) {
    throw new Error('No existe una cuenta con ese correo. Pide a la persona que se registre primero en Pulso.')
  }

  const [existing] = await db
    .select({ id: gymMemberships.id, isActive: gymMemberships.isActive })
    .from(gymMemberships)
    .where(and(eq(gymMemberships.gymId, access.gymId), eq(gymMemberships.userId, account.id)))
    .limit(1)

  if (existing?.isActive) throw new Error('Esa persona ya pertenece al equipo de este gimnasio.')
  await assertGymOperational(access.gymId)
  await assertGymLimit(access.gymId, 'staff')

  const membershipId = existing?.id ?? randomUUID()

  await db.transaction(async tx => {
    if (existing) {
      await tx.update(gymMemberships)
        .set({ role: 'staff', permissions: null, isActive: true })
        .where(eq(gymMemberships.id, existing.id))
    } else {
      await tx.insert(gymMemberships).values({
        id: membershipId,
        gymId: access.gymId,
        userId: account.id,
        role: 'staff',
        isActive: true,
      })
    }
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(),
      gymId: access.gymId,
      actorUserId: access.userId,
      action: 'team.member_added',
      entityType: 'gym_membership',
      entityId: membershipId,
      metadata: { role: 'staff', reactivated: Boolean(existing) },
    })
  })

  revalidateTeamViews()
  return { id: membershipId, name: account.name, email: account.email }
}

/**
 * Actualiza rol, estado y permisos de un miembro del equipo. Protege contra
 * dos errores graves: que un administrador se bloquee a sí mismo y que el
 * gimnasio se quede sin ningún administrador activo.
 */
export async function updateTeamMemberAccess(
  membershipId: string,
  input: {
    role: 'gym_admin' | 'staff'
    isActive: boolean
    permissions?: string[] | null
  },
) {
  const access = await requireGymContext('team.manage')

  if (typeof membershipId !== 'string' || !/^[\da-f-]{36}$/i.test(membershipId)) {
    throw new Error('Miembro del equipo inválido.')
  }
  if (!input || !editableRoles.has(input.role)) {
    throw new Error('El rol seleccionado no es válido.')
  }

  const [target] = await db
    .select({
      id: gymMemberships.id,
      userId: gymMemberships.userId,
      role: gymMemberships.role,
      isActive: gymMemberships.isActive,
      permissions: gymMemberships.permissions,
    })
    .from(gymMemberships)
    .where(and(eq(gymMemberships.id, membershipId), eq(gymMemberships.gymId, access.gymId)))
    .limit(1)

  if (!target) throw new Error('No encontramos a ese miembro en el equipo.')
  if (target.userId === access.userId) {
    throw new Error('No puedes cambiar tu propio acceso para no perder la administración del gimnasio.')
  }

  const removesAdmin = target.role === 'gym_admin' && (input.role !== 'gym_admin' || !input.isActive)
  if (removesAdmin) {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(gymMemberships)
      .where(and(
        eq(gymMemberships.gymId, access.gymId),
        eq(gymMemberships.role, 'gym_admin'),
        eq(gymMemberships.isActive, true),
        sql`${gymMemberships.id} <> ${membershipId}`,
      ))
    if (Number(row?.count ?? 0) === 0) {
      throw new Error('El gimnasio necesita al menos un administrador activo.')
    }
  }

  const occupiesNewStaffSeat = input.role === 'staff' && input.isActive && !(target.role === 'staff' && target.isActive)
  if (occupiesNewStaffSeat) {
    await assertGymOperational(access.gymId)
    await assertGymLimit(access.gymId, 'staff')
  }

  const normalized = input.role === 'gym_admin'
    ? null
    : input.permissions === undefined
      ? normalizePermissionOverrides(target.permissions)
      : normalizePermissionOverrides(input.permissions)
  const overrides = normalized?.filter(permission => !ADMIN_ONLY_PERMISSIONS.includes(permission)) ?? normalized

  await db.transaction(async tx => {
    await tx.update(gymMemberships)
      .set({ role: input.role, isActive: input.isActive, permissions: overrides })
      .where(and(eq(gymMemberships.id, membershipId), eq(gymMemberships.gymId, access.gymId)))
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(),
      gymId: access.gymId,
      actorUserId: access.userId,
      action: 'team.member_updated',
      entityType: 'gym_membership',
      entityId: membershipId,
      metadata: {
        role: input.role,
        isActive: input.isActive,
        permissionCount: overrides?.length ?? 0,
      },
    })
  })

  revalidateTeamViews()
  return { success: true as const }
}
