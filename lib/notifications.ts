import type { getCommunicationData } from '@/app/actions/communications'

export type CommunicationData = Awaited<ReturnType<typeof getCommunicationData>>
export type CommunicationSegment = 'Vencimientos' | 'Sin acceso' | 'Sin membresía' | 'Clases' | 'Cumpleaños'
export type NotificationCategory = 'sin-membresia' | 'sin-accesos' | 'por-vencer' | 'cumpleanos'
export type NotificationSeverity = 'critical' | 'warning' | 'info'

export type Notification = {
  id: string
  category: NotificationCategory
  segment: CommunicationSegment
  memberName: string
  detail: string
  severity: NotificationSeverity
  sortValue: number
}

const severityRank: Record<NotificationSeverity, number> = { critical: 0, warning: 1, info: 2 }

/**
 * Convierte los segmentos de `getCommunicationData()` en alertas listas para mostrar.
 * Función pura: la misma usan la campanita y los tests.
 */
export function buildNotifications(data: CommunicationData): Notification[] {
  const notifications: Notification[] = []

  for (const item of data.withoutMembership) {
    const overTwoMonths = item.daysSinceEnd > 60
    notifications.push({
      id: `sin-membresia:${item.id}:${item.endsOn}`,
      category: 'sin-membresia',
      segment: 'Sin membresía',
      memberName: item.memberName,
      detail: overTwoMonths
        ? `${item.planName} · ${item.daysSinceEnd} días sin membresía (más de 2 meses)`
        : `${item.planName} · ${item.daysSinceEnd} días sin membresía (más de 1 mes)`,
      severity: overTwoMonths ? 'critical' : 'warning',
      sortValue: -item.daysSinceEnd,
    })
  }

  for (const item of data.endingSoon) {
    notifications.push({
      id: `por-vencer:${item.id}:${item.endsOn}`,
      category: 'por-vencer',
      segment: 'Vencimientos',
      memberName: item.memberName,
      detail: item.daysLeft === 0
        ? `${item.planName} · vence hoy`
        : item.daysLeft === 1
          ? `${item.planName} · vence mañana`
          : `${item.planName} · vence en ${item.daysLeft} días`,
      severity: item.daysLeft <= 2 ? 'critical' : 'warning',
      sortValue: item.daysLeft,
    })
  }

  for (const item of data.inactive) {
    notifications.push({
      id: `sin-accesos:${item.id}`,
      category: 'sin-accesos',
      segment: 'Sin acceso',
      memberName: item.memberName,
      detail: 'Membresía vigente · sin accesos en los últimos 30 días',
      severity: 'warning',
      sortValue: 30,
    })
  }

  for (const item of data.birthdays) {
    notifications.push({
      id: `cumpleanos:${item.id}:${item.birthdayOn}`,
      category: 'cumpleanos',
      segment: 'Cumpleaños',
      memberName: item.memberName,
      detail: item.daysUntil === 0 ? 'Cumple años hoy' : `Cumple años en ${item.daysUntil} días`,
      severity: item.daysUntil === 0 ? 'warning' : 'info',
      sortValue: item.daysUntil,
    })
  }

  return notifications.sort((a, b) =>
    severityRank[a.severity] - severityRank[b.severity]
    || a.sortValue - b.sortValue
    || a.memberName.localeCompare(b.memberName, 'es'),
  )
}

export function countByCategory(notifications: Notification[]): Record<NotificationCategory, number> {
  return notifications.reduce((counts, item) => {
    counts[item.category] += 1
    return counts
  }, { 'sin-membresia': 0, 'sin-accesos': 0, 'por-vencer': 0, cumpleanos: 0 })
}
