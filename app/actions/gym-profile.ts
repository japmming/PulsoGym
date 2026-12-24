'use server'

import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { gymMemberships, gymProfiles } from '@/lib/db/schema'
import { getGymAccess } from '@/lib/gym-context'
import { hasPermission } from '@/lib/permissions'

const currencies = new Set(['PEN', 'USD', 'MXN', 'COP', 'CLP', 'ARS', 'EUR'])

async function requireUserId() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) throw new Error('Inicia sesión para configurar tu gimnasio')
  return session.user.id
}

/**
 * Devuelve el gimnasio activo del usuario. Si todavía no tiene membresía,
 * busca un perfil propio para permitir el onboarding inicial.
 */
export async function getGymProfile() {
  const access = await getGymAccess()
  if (access) {
    const [profile] = await db.select().from(gymProfiles).where(eq(gymProfiles.id, access.gymId)).limit(1)
    return profile ?? null
  }

  const userId = await requireUserId()
  const [profile] = await db.select().from(gymProfiles).where(eq(gymProfiles.userId, userId)).limit(1)
  return profile ?? null
}

export async function saveGymProfile(input: {
  name: string
  currency: string
  timezone: string
  phone: string
  address: string
  weekdaysHours: string
  weekendsHours: string
}) {
  const access = await getGymAccess()
  let userId: string
  let existing: { id: string; slug: string } | null = null

  if (access) {
    if (!hasPermission(access.permissions, 'settings.manage')) {
      return { error: 'Tu rol no tiene permiso para cambiar la configuración del gimnasio.' }
    }
    userId = access.userId
    existing = { id: access.gymId, slug: access.gym.slug }
  } else {
    userId = await requireUserId()
    const [ownProfile] = await db
      .select({ id: gymProfiles.id, slug: gymProfiles.slug })
      .from(gymProfiles)
      .where(eq(gymProfiles.userId, userId))
      .limit(1)
    existing = ownProfile ?? null
  }

  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  const currency = typeof input?.currency === 'string' ? input.currency : ''
  const timezone = typeof input?.timezone === 'string' ? input.timezone : ''
  const phone = typeof input?.phone === 'string' ? input.phone.trim() : ''
  const address = typeof input?.address === 'string' ? input.address.trim() : ''
  const weekdays = typeof input?.weekdaysHours === 'string' ? input.weekdaysHours.trim() : ''
  const weekends = typeof input?.weekendsHours === 'string' ? input.weekendsHours.trim() : ''

  if (name.length < 2 || name.length > 100) return { error: 'El nombre debe tener entre 2 y 100 caracteres.' }
  if (!currencies.has(currency)) return { error: 'Selecciona una moneda válida.' }
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone })
  } catch {
    return { error: 'Selecciona una zona horaria válida.' }
  }
  if (timezone.length > 80 || !timezone.includes('/')) return { error: 'Selecciona una zona horaria válida.' }
  if (phone.length > 40 || address.length > 180 || weekdays.length > 60 || weekends.length > 60) {
    return { error: 'Revisa los límites de longitud de los campos.' }
  }

  const slugBase = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  if (!slugBase) return { error: 'El nombre debe incluir letras o números.' }

  const slug = existing?.slug ?? `${slugBase}-${randomUUID().slice(0, 6)}`
  const profileId = existing?.id ?? randomUUID()

  try {
    await db.transaction(async tx => {
      if (existing) {
        await tx.update(gymProfiles).set({
          name,
          currency,
          timezone,
          phone: phone || null,
          address: address || null,
          openingHours: { weekdays, weekends },
          updatedAt: new Date(),
        }).where(eq(gymProfiles.id, existing.id))
      } else {
        await tx.insert(gymProfiles).values({
          id: profileId,
          userId,
          name,
          slug,
          currency,
          timezone,
          phone: phone || null,
          address: address || null,
          openingHours: { weekdays, weekends },
        })
      }

      // Garantiza la membresía de administrador del creador/equipo actual.
      await tx.insert(gymMemberships).values({
        id: randomUUID(),
        gymId: profileId,
        userId,
        role: 'gym_admin',
        isActive: true,
      }).onConflictDoNothing()
    })
  } catch {
    return { error: 'No se pudo guardar. Revisa si ya existe una configuración para este gimnasio.' }
  }

  revalidatePath('/resumen')
  revalidatePath('/configuracion')
  revalidatePath('/onboarding')
  return { success: true }
}
