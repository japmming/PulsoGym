import { cache } from 'react'
import { and, eq, isNull } from 'drizzle-orm'
import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { gymMembers, gymProfiles, memberPortalLinks } from '@/lib/db/schema'

/**
 * Contexto del portal del socio.
 *
 * La identidad es la cuenta de Better Auth. El gimnasio entrega un código de
 * un solo uso que vincula esa cuenta con el perfil de socio; a partir de ahí
 * el portal se abre con la sesión normal y el gimnasio puede revocarlo.
 */
export const getPortalSession = cache(async () => {
  return auth.api.getSession({ headers: await headers() })
})

export const getPortalAccess = cache(async () => {
  const session = await getPortalSession()
  if (!session?.user) return null

  const [row] = await db
    .select({
      linkId: memberPortalLinks.id,
      gymId: memberPortalLinks.gymId,
      memberId: memberPortalLinks.memberId,
      gymName: gymProfiles.name,
      gymSlug: gymProfiles.slug,
      gymCurrency: gymProfiles.currency,
      gymTimezone: gymProfiles.timezone,
      gymAddress: gymProfiles.address,
      gymPhone: gymProfiles.phone,
      gymOpeningHours: gymProfiles.openingHours,
      memberName: gymMembers.name,
      memberEmail: gymMembers.email,
      memberPhone: gymMembers.phone,
      memberBirthDate: gymMembers.birthDate,
      memberStatus: gymMembers.status,
    })
    .from(memberPortalLinks)
    .innerJoin(gymMembers, and(
      eq(gymMembers.id, memberPortalLinks.memberId),
      eq(gymMembers.gymId, memberPortalLinks.gymId),
    ))
    .innerJoin(gymProfiles, eq(gymProfiles.id, memberPortalLinks.gymId))
    .where(and(
      eq(memberPortalLinks.userId, session.user.id),
      isNull(memberPortalLinks.revokedAt),
    ))
    .orderBy(memberPortalLinks.createdAt)
    .limit(1)

  if (!row) return null

  return {
    linkId: row.linkId,
    gymId: row.gymId,
    memberId: row.memberId,
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
    },
    gym: {
      name: row.gymName,
      slug: row.gymSlug,
      currency: row.gymCurrency.trim(),
      timezone: row.gymTimezone,
      address: row.gymAddress,
      phone: row.gymPhone,
      openingHours: row.gymOpeningHours,
    },
    member: {
      id: row.memberId,
      name: row.memberName,
      email: row.memberEmail,
      phone: row.memberPhone,
      birthDate: row.memberBirthDate,
      status: row.memberStatus,
    },
  }
})

/** Exige una cuenta vinculada al perfil de socio. */
export async function requirePortalAccess() {
  const access = await getPortalAccess()
  if (!access) throw new Error('Inicia sesión con tu cuenta de socio para continuar')
  return access
}

/** Fecha de hoy en la zona horaria del gimnasio, en formato YYYY-MM-DD. */
export function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}
