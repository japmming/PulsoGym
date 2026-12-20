import type { Metadata } from 'next'
import MemberPortal from '@/components/member-portal'
import PortalEntry from '@/components/portal-entry'
import { getPortalAccess, getPortalSession } from '@/lib/member-portal'
import { getPortalDashboard } from '@/app/actions/portal'

export const metadata: Metadata = {
  title: 'Portal del socio · Pulso',
  description: 'Consulta tu membresía, tus pagos, tus clases y tu pase de acceso en el portal del socio.',
}

export default async function PortalPage() {
  const session = await getPortalSession()
  if (session?.user) {
    const access = await getPortalAccess()
    if (access) {
      const data = await getPortalDashboard()
      return <MemberPortal data={data} />
    }
  }
  return <PortalEntry signedIn={Boolean(session?.user)} />
}
