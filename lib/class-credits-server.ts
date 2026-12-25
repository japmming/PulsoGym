/** Reglas de créditos de clase compartidas entre portal y recepción. */

import { and, desc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { gymMembers, memberMemberships, membershipPlans } from '@/lib/db/schema'
import { hasClassCredit } from '@/lib/class-credits'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export type ClassMemberIdentity = {
  id: string
  name: string
  phone: string | null
}

/** Resuelve la identidad del socio por memberId; el nombre se usa sólo en datos legados. */
export async function resolveClassMember(
  tx: Tx,
  gymId: string,
  memberId: string | null | undefined,
  memberName: string,
): Promise<ClassMemberIdentity | null> {
  if (memberId) {
    const [member] = await tx.select({ id: gymMembers.id, name: gymMembers.name, phone: gymMembers.phone })
      .from(gymMembers)
      .where(and(eq(gymMembers.id, memberId), eq(gymMembers.gymId, gymId))).limit(1)
    if (member) return member
    return null
  }
  const key = memberName.trim().toLocaleLowerCase()
  const [member] = await tx.select({ id: gymMembers.id, name: gymMembers.name, phone: gymMembers.phone })
    .from(gymMembers)
    .where(and(eq(gymMembers.gymId, gymId), sql`lower(trim(${gymMembers.name})) = ${key}`)).limit(1)
  return member ?? null
}

export async function activeClassMembership(tx: Tx, gymId: string, memberId: string, today: string) {
  const [membership] = await tx.select({
    id: memberMemberships.id,
    creditsUsed: memberMemberships.creditsUsed,
    classCredits: membershipPlans.classCredits,
  })
    .from(memberMemberships)
    .innerJoin(membershipPlans, and(eq(membershipPlans.id, memberMemberships.planId), eq(membershipPlans.gymId, gymId)))
    .where(and(
      eq(memberMemberships.gymId, gymId),
      eq(memberMemberships.memberId, memberId),
      eq(memberMemberships.status, 'active'),
      sql`${memberMemberships.startsOn} <= ${today}`,
      sql`${memberMemberships.endsOn} >= ${today}`,
    ))
    .orderBy(desc(memberMemberships.endsOn)).limit(1)
  return membership ?? null
}

/** Descuenta un crédito de la membresía vigente. Lanza si no hay créditos. */
export async function chargeClassCredit(tx: Tx, gymId: string, memberId: string, today: string) {
  const membership = await activeClassMembership(tx, gymId, memberId, today)
  if (!membership) return { ok: false as const, reason: 'no-membership' as const, creditsAllowed: 0, creditsUsed: 0 }
  if (!hasClassCredit(membership.classCredits, membership.creditsUsed)) {
    return {
      ok: false as const,
      reason: 'no-credits' as const,
      creditsAllowed: Number(membership.classCredits ?? 0),
      creditsUsed: membership.creditsUsed,
    }
  }
  // Descuento condicional atómico: dos reservas simultáneas en clases distintas
  // no pueden leer el mismo `creditsUsed` y descontar de más.
  const [updated] = await tx.update(memberMemberships)
    .set({ creditsUsed: sql`${memberMemberships.creditsUsed} + 1`, updatedAt: new Date() })
    .where(and(
      eq(memberMemberships.id, membership.id),
      eq(memberMemberships.gymId, gymId),
      sql`(${membership.classCredits} is null or ${memberMemberships.creditsUsed} < ${membership.classCredits ?? 0})`,
    ))
    .returning({ creditsUsed: memberMemberships.creditsUsed })
  if (!updated) {
    return {
      ok: false as const,
      reason: 'no-credits' as const,
      creditsAllowed: Number(membership.classCredits ?? 0),
      creditsUsed: membership.creditsUsed,
    }
  }
  return {
    ok: true as const,
    membershipId: membership.id,
    creditsAllowed: membership.classCredits,
    creditsUsed: updated.creditsUsed,
  }
}

/** Devuelve un crédito previamente descontado al cancelar una reserva confirmada. */
export async function refundClassCredit(tx: Tx, gymId: string, memberId: string, today: string) {
  const membership = await activeClassMembership(tx, gymId, memberId, today)
  if (!membership || membership.creditsUsed <= 0) return false
  await tx.update(memberMemberships)
    .set({ creditsUsed: sql`greatest(0, ${memberMemberships.creditsUsed} - 1)`, updatedAt: new Date() })
    .where(and(eq(memberMemberships.id, membership.id), eq(memberMemberships.gymId, gymId)))
  return true
}
