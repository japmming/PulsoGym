'use client'

import { useRouter } from 'next/navigation'
import CommunicationsCenter from '@/components/communications-center'
import type { CommunicationData } from '@/app/actions/communications'
import type { CommunicationSegment } from '@/lib/notifications'

type Props = {
  data: CommunicationData
  initialSegment: CommunicationSegment
}

export default function CommunicationsPage({ data, initialSegment }: Props) {
  const router = useRouter()

  return (
    <CommunicationsCenter
      key={initialSegment}
      data={data}
      initialSegment={initialSegment}
      onAddContact={() => router.push('/socios')}
    />
  )
}
