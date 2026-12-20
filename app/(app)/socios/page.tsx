import MemberManagement from '@/components/member-management'
import { getMemberCounts, listGymMembers } from '@/app/actions/gym-members'
import { getMembershipData } from '@/app/actions/memberships'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import { hasPermission } from '@/lib/permissions'

export default async function SociosPage() {
  const access = await resolveDashboardAccess('members.view')
  const [memberTable, counts, membershipData] = await Promise.all([
    listGymMembers({ page: 1, pageSize: 10, sort: 'createdAt', direction: 'desc' }),
    getMemberCounts(),
    hasPermission(access.permissions, 'memberships.view')
      ? getMembershipData()
      : Promise.resolve({ plans: [], assignments: [] }),
  ])

  return (
    <MemberManagement
      initialTable={memberTable}
      counts={counts}
      plans={membershipData.plans}
      canManage={hasPermission(access.permissions, 'members.manage')}
    />
  )
}
