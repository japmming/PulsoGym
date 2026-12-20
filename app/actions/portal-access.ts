'use server'

import { and, eq, isNull } from 'drizzle-orm'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { gymAuditLogs, gymMembers, memberPortalCodes, memberPortalLinks } from '@/lib/db/schema'
import { requireGymContext } from '@/lib/gym-context'
import { formatPortalCode, PORTAL_CODE_ALPHABET, PORTAL_CODE_LENGTH, PORTAL_INVITE_DAYS } from '@/lib/portal'

export type PortalCodeResult = {
  id: string
  code: string
  expiresAt: string
}

function hashPortalCode(code: string) {
  return createHash('sha256').update(code).digest('hex')
}

/**
 * Genera un código de activación de un solo uso para que el socio vincule su
 * cuenta al perfil del gimnasio. Sólo se muestra una vez.
 */
export async function createPortalCode(memberId: string): Promise<PortalCodeResult> {
  const { userId, gymId } = await requireGymContext('members.manage')
  if (typeof memberId !== 'string' || !/^[\da-f-]{36}$/i.test(memberId)) throw new Error('Socio inválido.')

  const [member] = await db.select({ id: gymMembers.id, status: gymMembers.status }).from(gymMembers)
    .where(and(eq(gymMembers.id, memberId), eq(gymMembers.gymId, gymId))).limit(1)
  if (!member) throw new Error('No encontramos este socio.')
  if (member.status !== 'active') throw new Error('Activa primero el perfil del socio para darle acceso al portal.')

  const [activeLink] = await db.select({ id: memberPortalLinks.id }).from(memberPortalLinks)
    .where(and(
      eq(memberPortalLinks.memberId, memberId),
      eq(memberPortalLinks.gymId, gymId),
      isNull(memberPortalLinks.revokedAt),
    )).limit(1)
  if (activeLink) throw new Error('El socio ya tiene el portal activo. Revoca su acceso antes de generar un código nuevo.')

  let code = ''
  for (let index = 0; index < PORTAL_CODE_LENGTH; index += 1) {
    code += PORTAL_CODE_ALPHABET[randomInt(PORTAL_CODE_ALPHABET.length)]
  }
  const codeId = randomUUID()
  const expiresAt = new Date(Date.now() + PORTAL_INVITE_DAYS * 86_400_000)

  await db.transaction(async tx => {
    // Un socio puede tener varios códigos vencidos o sin usar: al emitir uno
    // nuevo, los pendientes anteriores dejan de servir.
    await tx.update(memberPortalCodes).set({ revokedAt: new Date() })
      .where(and(
        eq(memberPortalCodes.gymId, gymId),
        eq(memberPortalCodes.memberId, memberId),
        isNull(memberPortalCodes.usedAt),
        isNull(memberPortalCodes.revokedAt),
      ))
    await tx.insert(memberPortalCodes).values({
      id: codeId,
      gymId,
      memberId,
      createdByUserId: userId,
      codeHash: hashPortalCode(code),
      expiresAt,
    })
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(),
      gymId,
      actorUserId: userId,
      action: 'portal.code_created',
      entityType: 'member',
      entityId: memberId,
      metadata: { codeId, expiresAt: expiresAt.toISOString() },
    })
  })

  revalidatePath('/socios')
  revalidatePath('/portal')
  return { id: codeId, code: formatPortalCode(code), expiresAt: expiresAt.toISOString() }
}

/** Revoca el vínculo activo y cualquier código pendiente del socio. */
export async function revokePortalAccess(memberId: string) {
  const { userId, gymId } = await requireGymContext('members.manage')
  if (typeof memberId !== 'string' || !/^[\da-f-]{36}$/i.test(memberId)) throw new Error('Socio inválido.')

  const [link] = await db.select({ id: memberPortalLinks.id }).from(memberPortalLinks)
    .where(and(
      eq(memberPortalLinks.gymId, gymId),
      eq(memberPortalLinks.memberId, memberId),
      isNull(memberPortalLinks.revokedAt),
    )).limit(1)
  const pendingCodes = await db.select({ id: memberPortalCodes.id }).from(memberPortalCodes)
    .where(and(
      eq(memberPortalCodes.gymId, gymId),
      eq(memberPortalCodes.memberId, memberId),
      isNull(memberPortalCodes.usedAt),
      isNull(memberPortalCodes.revokedAt),
    ))
  if (!link && !pendingCodes.length) throw new Error('Este socio no tiene un acceso activo.')

  await db.transaction(async tx => {
    if (link) {
      await tx.update(memberPortalLinks).set({ revokedAt: new Date() })
        .where(eq(memberPortalLinks.id, link.id))
    }
    if (pendingCodes.length) {
      await tx.update(memberPortalCodes).set({ revokedAt: new Date() })
        .where(and(
          eq(memberPortalCodes.gymId, gymId),
          eq(memberPortalCodes.memberId, memberId),
          isNull(memberPortalCodes.usedAt),
          isNull(memberPortalCodes.revokedAt),
        ))
    }
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(),
      gymId,
      actorUserId: userId,
      action: 'portal.revoked',
      entityType: 'member',
      entityId: memberId,
      metadata: { hadLink: Boolean(link), pendingCodes: pendingCodes.length },
    })
  })

  revalidatePath('/socios')
  revalidatePath('/portal')
  return { ok: true as const }
}
