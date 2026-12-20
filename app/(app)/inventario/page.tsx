import InventoryManagement from '@/components/inventory-management'
import { getRetailData, getRetailReport, listProductSales, listProducts } from '@/app/actions/products'
import { resolveDashboardAccess } from '@/lib/dashboard-access'
import { hasPermission } from '@/lib/permissions'

export default async function InventarioPage() {
  const access = await resolveDashboardAccess('products.view')
  const [overview, report, catalog, sales] = await Promise.all([
    getRetailData(),
    getRetailReport(30),
    listProducts({ page: 1, pageSize: 10, sort: 'name', direction: 'asc' }),
    listProductSales({ page: 1, pageSize: 10, sort: 'createdAt', direction: 'desc' }),
  ])

  return (
    <InventoryManagement
      overview={overview}
      initialReport={report}
      initialCatalog={catalog}
      initialSales={sales}
      canManage={hasPermission(access.permissions, 'products.manage')}
    />
  )
}
