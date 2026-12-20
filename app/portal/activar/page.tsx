import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import PortalEntry from '@/components/portal-entry'
import { getGymAccess } from '@/lib/gym-context'
import { getPortalAccess, getPortalSession } from '@/lib/member-portal'
import { normalizePortalCode } from '@/lib/portal'

export const metadata: Metadata = {
  title: 'Activar acceso · Portal del socio',
}

export default async function PortalActivationPage({ searchParams }: { searchParams: Promise<{ codigo?: string | string[] }> }) {
  const params = await searchParams
  const rawCode = typeof params.codigo === 'string' ? params.codigo : ''
  const code = normalizePortalCode(rawCode)
  const session = await getPortalSession()

  if (!session?.user) {
    const next = code ? `/portal/activar?codigo=${code}` : '/portal'
    redirect(`/sign-in?next=${encodeURIComponent(next)}`)
  }

  const [access, staffAccess] = await Promise.all([getPortalAccess(), getGymAccess()])
  if (access) redirect('/portal')
  if (!code) redirect('/portal')

  // Si la sesión pertenece al equipo del gimnasio no consumimos el código por
  // accidente: el socio debe activarlo desde su propia cuenta.
  return <PortalEntry signedIn initialCode={code} autoActivate={!staffAccess} staffSession={Boolean(staffAccess)} />
}
