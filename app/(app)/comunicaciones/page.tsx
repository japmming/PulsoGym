import CommunicationsPage from '@/components/communications-page'
import { getCommunicationData, listCommunicationRecipients } from '@/app/actions/communications'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import type { CommunicationSegment } from '@/lib/notifications'

const SEGMENTS: CommunicationSegment[] = ['Vencimientos', 'Sin acceso', 'Sin membresía', 'Clases', 'Cumpleaños']

function resolveSegment(value: string | undefined): CommunicationSegment {
  return SEGMENTS.find(segment => segment === value) ?? 'Vencimientos'
}

export default async function ComunicacionesPage({
  searchParams,
}: {
  searchParams: Promise<{ segment?: string }>
}) {
  await resolveDashboardAccess('communications.view')
  const params = await searchParams
  const segment = resolveSegment(params.segment)
  const [data, initialTable] = await Promise.all([
    getCommunicationData(),
    listCommunicationRecipients({ page: 1, pageSize: 10, sort: 'urgency', direction: 'asc', segment }),
  ])

  return <CommunicationsPage data={data} initialTable={initialTable} initialSegment={segment} />
}
