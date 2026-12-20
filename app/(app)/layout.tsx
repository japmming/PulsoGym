import DashboardShell from '@/components/dashboard-shell'
import { getCommunicationData } from '@/app/actions/communications'
import { getNavigationSummary } from '@/app/actions/navigation'
import { getBillingGateForGym } from '@/lib/billing-server'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import type { CommunicationData } from '@/lib/notifications'
import { hasPermission } from '@/lib/permissions'

function emptyCommunicationData(gymName: string): CommunicationData {
  return {
    gymName,
    endingSoon: [],
    classReminders: [],
    inactive: [],
    withoutMembership: [],
    birthdays: [],
  }
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const access = await resolveDashboardAccess('dashboard.view')
  const [navigation, communicationData, billingGate] = await Promise.all([
    getNavigationSummary(),
    hasPermission(access.permissions, 'communications.view')
      ? getCommunicationData()
      : Promise.resolve(emptyCommunicationData(access.gym.name)),
    getBillingGateForGym(access.gymId),
  ])

  return (
    <DashboardShell
      userName={access.user.name}
      role={access.role}
      permissions={access.permissions}
      gym={{ name: access.gym.name, slug: access.gym.slug }}
      memberCount={navigation.memberCount}
      attendanceToday={navigation.attendanceToday}
      communicationData={communicationData}
      billingAlert={billingGate.level === 'ok' ? null : billingGate}
    >
      {children}
    </DashboardShell>
  )
}
