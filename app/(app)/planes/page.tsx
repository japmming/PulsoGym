import MembershipManagement from '@/components/membership-management'
import { getGymMembers } from '@/app/actions/gym-members'
import { getMembershipData, listAssignments } from '@/app/actions/memberships'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import { hasPermission } from '@/lib/permissions'

export default async function PlanesPage() {
  const access = await resolveDashboardAccess('memberships.view')
  const [membershipData, assignmentTable, members] = await Promise.all([
    getMembershipData(),
    listAssignments({ page: 1, pageSize: 10, sort: 'createdAt', direction: 'desc' }),
    hasPermission(access.permissions, 'members.view') ? getGymMembers() : Promise.resolve([]),
  ])

  return (
    <MembershipManagement
      initialPlans={membershipData.plans}
      initialAssignments={assignmentTable}
      assignmentCounts={assignmentTable.counts}
      members={members}
      timeZone={access.gym.timezone}
      canAssign={hasPermission(access.permissions, 'memberships.manage')}
      canManagePlans={hasPermission(access.permissions, 'plans.manage')}
    />
  )
}
