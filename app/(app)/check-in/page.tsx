import LiveCheckinPanel from '@/components/checkin-panel'
import { getCheckinData, listCheckinMembers, listCheckinRecords } from '@/app/actions/checkins'
import { resolveDashboardAccess } from '@/lib/dashboard-access'

export default async function CheckinPage() {
  await resolveDashboardAccess('checkins.operate')
  const [data, roster, recent] = await Promise.all([
    getCheckinData(),
    listCheckinMembers({ page: 1, pageSize: 10, sort: 'name', direction: 'asc' }),
    listCheckinRecords({ page: 1, pageSize: 10, sort: 'checkedAt', direction: 'desc' }),
  ])

  return <LiveCheckinPanel initialMembers={data.members} initialRecords={data.records} initialRoster={roster} initialRecent={recent} timeZone={data.timeZone} />
}
