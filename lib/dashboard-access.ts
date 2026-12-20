import { redirect } from 'next/navigation'
import { getGymAccess } from '@/lib/gym-context'
import { getPortalAccess, getPortalSession } from '@/lib/member-portal'
import { hasPermission, type Permission } from '@/lib/permissions'

/**
 * Resuelve el acceso del panel para una página concreta. Si la cuenta es de un
 * socio se envía al portal; si no tiene permiso, vuelve al resumen.
 */
export async function resolveDashboardAccess(permission?: Permission) {
  const access = await getGymAccess()
  if (!access) {
    const session = await getPortalSession()
    if (!session?.user) redirect('/sign-in')
    const portalAccess = await getPortalAccess()
    redirect(portalAccess ? '/portal' : '/onboarding')
  }
  if (permission && !hasPermission(access.permissions, permission)) {
    redirect('/resumen')
  }
  return access
}
