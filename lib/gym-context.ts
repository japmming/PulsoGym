'use server'

import { cache } from 'react'
import { and, eq, inArray } from 'drizzle-orm'
import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { gymMemberships, gymProfiles } from '@/lib/db/schema'
import {
  PERMISSION_META,
  resolvePermissions,
  type GymRole,
  type Permission,
} from '@/lib/permissions'

/** La sesión se resuelve una sola vez por petición aunque la use cada acción. */
const getSession = cache(async () => {
  return auth.api.getSession({ headers: await headers() })
})

/**
 * Contexto de acceso del usuario al gimnasio activo. Incluye rol, permisos
 * efectivos y datos del negocio para evitar consultas repetidas en la página.
 * Devuelve null cuando el usuario no tiene una membresía activa de gestión.
 */
export const getGymAccess = cache(async () => {
  const session = await getSession()
  if (!session?.user) return null

  const [membership] = await db
    .select({
      gymId: gymProfiles.id,
      userId: gymMemberships.userId,
      role: gymMemberships.role,
      overrides: gymMemberships.permissions,
      gymName: gymProfiles.name,
      gymSlug: gymProfiles.slug,
      gymCurrency: gymProfiles.currency,
      gymTimezone: gymProfiles.timezone,
      gymPhone: gymProfiles.phone,
      gymAddress: gymProfiles.address,
    })
    .from(gymMemberships)
    .innerJoin(gymProfiles, eq(gymProfiles.id, gymMemberships.gymId))
    .where(and(
      eq(gymMemberships.userId, session.user.id),
      eq(gymMemberships.isActive, true),
      inArray(gymMemberships.role, ['gym_admin', 'staff']),
    ))
    .limit(1)

  if (!membership) return null

  const role = membership.role as GymRole
  return {
    gymId: membership.gymId,
    userId: membership.userId,
    role,
    permissions: resolvePermissions(role, membership.overrides),
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
    },
    gym: {
      name: membership.gymName,
      slug: membership.gymSlug,
      currency: membership.gymCurrency.trim(),
      timezone: membership.gymTimezone,
      phone: membership.gymPhone,
      address: membership.gymAddress,
    },
  }
})

/**
 * Exige una sesión con acceso al gimnasio y, opcionalmente, un permiso
 * concreto. Las Server Actions deben declarar el permiso que consumen para
 * que la autorización no dependa sólo de la interfaz.
 */
export async function requireGymContext(permission?: Permission) {
  const access = await getGymAccess()
  if (!access) throw new Error('Inicia sesión con una cuenta del equipo para continuar')

  if (permission && !access.permissions.includes(permission)) {
    const label = PERMISSION_META[permission]?.label.toLowerCase() ?? 'esta acción'
    throw new Error(`Tu rol no tiene acceso a ${label}. Pide permiso a un administrador.`)
  }

  return access
}

/** Devuelve el usuario actual sólo si además es administrador del gimnasio. */
export async function requireGymUserId() {
  const access = await getGymAccess()
  if (!access) throw new Error('Inicia sesión con una cuenta del equipo para continuar')
  if (access.role !== 'gym_admin') throw new Error('Sólo un administrador puede realizar esta acción')
  return access.userId
}
