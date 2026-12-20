import DashboardSummary from '@/components/dashboard-summary'
import { getCheckinData, type CheckinMember, type CheckinRecord } from '@/app/actions/checkins'
import { getClassSchedule } from '@/app/actions/classes'
import { getDashboardMetrics } from '@/app/actions/dashboard-metrics'
import { getMemberSummary, type MemberSummary } from '@/app/actions/gym-members'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import { hasPermission } from '@/lib/permissions'

export default async function ResumenPage() {
  const access = await resolveDashboardAccess('dashboard.view')
  const canViewMembers = hasPermission(access.permissions, 'members.view')
  const canViewClasses = hasPermission(access.permissions, 'classes.view')
  const canOperateCheckins = hasPermission(access.permissions, 'checkins.operate')

  const [metrics, memberSummary, classSessions, checkinData] = await Promise.all([
    getDashboardMetrics(),
    canViewMembers ? getMemberSummary() : Promise.resolve<MemberSummary | null>(null),
    canViewClasses ? getClassSchedule() : Promise.resolve([]),
    canOperateCheckins
      ? getCheckinData()
      : Promise.resolve({ members: [] as CheckinMember[], records: [] as CheckinRecord[], timeZone: access.gym.timezone }),
  ])

  return (
    <DashboardSummary
      userName={access.user.name}
      gymName={access.gym.name}
      currency={access.gym.currency}
      metrics={metrics}
      permissions={access.permissions}
      memberSummary={memberSummary}
      classSessions={classSessions}
      checkinMembers={checkinData.members}
      checkinRecords={checkinData.records}
      checkinTimeZone={checkinData.timeZone}
    />
  )
}
