import CommunicationsPage from '@/components/communications-page'
import { getCommunicationData } from '@/app/actions/communications'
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
  // El layout y esta página comparten el mismo cálculo por `cache()`; el
  // listado se deriva en el cliente a partir de `data`, sin viajes extra.
  const data = await getCommunicationData()

  return <CommunicationsPage data={data} initialSegment={segment} />
}
