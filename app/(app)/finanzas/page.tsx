import PaymentManagement from '@/components/payment-management'
import { getCollectionReport, getFinanceOverview, listCashDaily, listCashSessions } from '@/app/actions/cash'
import { getGymMembers } from '@/app/actions/gym-members'
import { getMembershipData } from '@/app/actions/memberships'
import { getPaymentStats, listPayments } from '@/app/actions/payments'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import { hasPermission } from '@/lib/permissions'

export default async function FinanzasPage() {
  const access = await resolveDashboardAccess('finance.view')
  const [payments, stats, members, membershipData, overview, report, sessionsTable, dailyTable] = await Promise.all([
    listPayments({ page: 1, pageSize: 10, sort: 'createdAt', direction: 'desc' }),
    getPaymentStats(),
    hasPermission(access.permissions, 'members.view') ? getGymMembers() : Promise.resolve([]),
    hasPermission(access.permissions, 'memberships.view')
      ? getMembershipData()
      : Promise.resolve({ plans: [], assignments: [] }),
    getFinanceOverview(),
    getCollectionReport(30),
    listCashSessions({ page: 1, pageSize: 8, sort: 'businessDate', direction: 'desc' }),
    listCashDaily({ page: 1, pageSize: 10, sort: 'date', direction: 'desc', days: 30 }),
  ])

  return (
    <PaymentManagement
      initialTable={payments}
      stats={stats}
      members={members}
      plans={membershipData.plans}
      overview={overview}
      report={report}
      initialSessionsTable={sessionsTable}
      initialDailyTable={dailyTable}
      canManage={hasPermission(access.permissions, 'finance.manage')}
    />
  )
}
