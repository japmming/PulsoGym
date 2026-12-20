import TeamManagement from '@/components/team-management'
import { getTeamCounts, listTeamMembers } from '@/app/actions/team'
import { resolveDashboardAccess } from '@/lib/dashboard-access'

export default async function EquipoPage() {
  await resolveDashboardAccess('team.manage')
  const [table, counts] = await Promise.all([
    listTeamMembers({ page: 1, pageSize: 10, sort: 'createdAt', direction: 'desc' }),
    getTeamCounts(),
  ])

  return <TeamManagement initialTable={table} counts={counts} />
}
