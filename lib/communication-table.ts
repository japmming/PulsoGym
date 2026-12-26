/** Filtrado, orden y paginación de destinatarios de comunicaciones (lado cliente y servidor). */

import { compareBy, normalizeTableQuery, sliceTable, type TableQuery, type TableResult } from './pagination.ts'
import type { CommunicationData, CommunicationSegment } from './notifications.ts'

export type CommunicationItem =
  | CommunicationData['endingSoon'][number]
  | CommunicationData['inactive'][number]
  | CommunicationData['withoutMembership'][number]
  | CommunicationData['classReminders'][number]
  | CommunicationData['birthdays'][number]

export type CommunicationTableQuery = TableQuery & { segment?: CommunicationSegment | string | null }

export const COMMUNICATION_SORTS = ['name', 'urgency'] as const

export function segmentItems(data: CommunicationData, segment?: string | null): CommunicationItem[] {
  if (segment === 'Sin acceso') return data.inactive
  if (segment === 'Sin membresía') return data.withoutMembership
  if (segment === 'Clases') return data.classReminders
  if (segment === 'Cumpleaños') return data.birthdays
  return data.endingSoon
}

export function sliceCommunicationRecipients(
  data: CommunicationData,
  query: CommunicationTableQuery = {},
): TableResult<CommunicationItem> {
  const parsed = normalizeTableQuery(query, COMMUNICATION_SORTS)
  const search = parsed.search.toLocaleLowerCase('es')
  const items = segmentItems(data, query.segment).filter(
    item => !search || `${item.memberName} ${item.phone ?? ''}`.toLocaleLowerCase('es').includes(search),
  )
  const sorted = [...items].sort(compareBy((item: CommunicationItem) => {
    if (parsed.sort === 'name') return item.memberName
    if ('daysLeft' in item) return item.daysLeft
    if ('daysSinceEnd' in item) return -item.daysSinceEnd
    if ('daysUntil' in item) return item.daysUntil
    if ('startsAt' in item) return item.startsAt
    return 0
  }, parsed.direction))
  return sliceTable(sorted, parsed)
}
