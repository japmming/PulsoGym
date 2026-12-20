import { redirect } from 'next/navigation'
import BillingCenter from '@/components/billing-center'
import { getBillingOverview, listBillingInvoices } from '@/app/actions/billing'
import { resolveDashboardAccess } from '@/lib/dashboard-access'

export default async function SuscripcionPage({
  searchParams,
}: {
  searchParams: Promise<{ pago?: string; payment_id?: string; collection_id?: string }>
}) {
  const access = await resolveDashboardAccess('dashboard.view')
  if (access.role !== 'gym_admin') redirect('/resumen')
  const [overview, initialInvoices, params] = await Promise.all([
    getBillingOverview(),
    listBillingInvoices({ page: 1, pageSize: 10, sort: 'createdAt', direction: 'desc' }),
    searchParams,
  ])
  const paymentId = params.payment_id ?? params.collection_id ?? null

  return (
    <BillingCenter
      initialOverview={overview}
      initialInvoices={initialInvoices}
      paymentReturn={params.pago ?? null}
      paymentId={paymentId && /^\d{1,32}$/.test(paymentId) ? paymentId : null}
    />
  )
}
