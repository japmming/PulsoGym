import ClassSchedule from '@/components/class-schedule'
import { getClassSchedule, listClassSessions } from '@/app/actions/classes'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import { hasPermission } from '@/lib/permissions'

export default async function ClasesPage() {
  const access = await resolveDashboardAccess('classes.view')
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: access.gym.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const [sessions, table] = await Promise.all([
    getClassSchedule(),
    listClassSessions({ page: 1, pageSize: 10, sort: 'startsAt', direction: 'asc', date: today }),
  ])

  return (
    <ClassSchedule
      initialSessions={sessions}
      initialTable={table}
      canManage={hasPermission(access.permissions, 'classes.manage')}
    />
  )
}
