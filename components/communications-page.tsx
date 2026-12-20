'use client'

import { useRouter } from 'next/navigation'
import CommunicationsCenter from '@/components/communications-center'
import type { CommunicationData } from '@/app/actions/communications'
import type { CommunicationSegment } from '@/lib/notifications'
import type { TableResult } from '@/lib/pagination'

type Props = {
  data: CommunicationData
  initialTable: TableResult<any>
  initialSegment: CommunicationSegment
}

export default function CommunicationsPage({ data, initialTable, initialSegment }: Props) {
  const router = useRouter()

  return (
    <CommunicationsCenter
      key={initialSegment}
      data={data}
      initialTable={initialTable}
      initialSegment={initialSegment}
      onAddContact={() => router.push('/socios')}
    />
  )
}
