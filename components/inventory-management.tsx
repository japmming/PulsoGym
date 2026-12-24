'use client'

import { useEffect, useMemo, useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle, ArrowDownLeft, Banknote, Boxes, Check, ChevronDown, CircleAlert, CreditCard,
  Download, Minus, Package, PackageCheck, PackageX, Pencil, Plus, Receipt, RotateCcw,
  Search, ShoppingBag, Smartphone, TrendingUp, UserRound, Wallet, X,
} from 'lucide-react'
import {
  createProduct,
  getRetailReport,
  listProductSales,
  listProducts,
  registerProductSale,
  searchMembersForSale,
  setProductActive,
  updateProduct,
  voidProductSale,
  type ProductRecord,
  type ProductSaleRecord,
  type ProductTableQuery,
  type RetailOverview,
  type RetailReport,
  type SaleTableQuery,
} from '@/app/actions/products'
import type { PaymentMethod } from '@/lib/payment-types'
import { profitMargin, stockState } from '@/lib/retail-cycle'
import Pagination, { TableSort, type SortOption } from '@/components/pagination'
import { usePagedTable } from '@/components/use-paged-table'
import type { TableResult } from '@/lib/pagination'

type Props = {
  overview: RetailOverview
  initialReport: RetailReport
  initialCatalog: TableResult<ProductRecord>
  initialSales: TableResult<ProductSaleRecord>
  canManage: boolean
}

const PRODUCT_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'name', label: 'Nombre' },
  { value: 'createdAt', label: 'Más recientes' },
  { value: 'price', label: 'Precio' },
  { value: 'stock', label: 'Stock' },
]

const SALE_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'createdAt', label: 'Más recientes' },
  { value: 'total', label: 'Importe' },
  { value: 'memberName', label: 'Socio' },
]

type View = 'pos' | 'catalog' | 'sales'
type CatalogFilter = 'all' | 'low' | 'out' | 'archived'

type ProductForm = {
  name: string
  sku: string
  category: string
  price: string
  cost: string
  stock: string
  minStock: string
}

const methodLabels: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  yape: 'Yape / Plin',
  transfer: 'Transferencia',
  card: 'Tarjeta',
}

const methodIcons: Record<PaymentMethod, typeof Banknote> = {
  cash: Banknote,
  yape: Smartphone,
  transfer: ArrowDownLeft,
  card: CreditCard,
}

const rangeLabels = [7, 30, 90]

const emptyForm: ProductForm = { name: '', sku: '', category: '', price: '', cost: '', stock: '0', minStock: '0' }

const stockLabels = { ok: 'Disponible', low: 'Stock bajo', out: 'Agotado' } as const

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value)).replace('.', '')
}

function formatDay(value: string, options: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC', ...options,
  }).format(new Date(`${value}T12:00:00Z`)).replace('.', '')
}

function csvCell(value: unknown) {
  const text = value == null ? '' : String(value)
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export default function InventoryManagement({ overview, initialReport, initialCatalog, initialSales, canManage }: Props) {
  const router = useRouter()
  const [view, setView] = useState<View>('pos')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState<{ productId: string; quantity: number }[]>([])
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [saleNote, setSaleNote] = useState('')
  const [memberQuery, setMemberQuery] = useState('')
  const [memberResults, setMemberResults] = useState<{ id: string; name: string; documentNumber: string | null }[]>([])
  const [selectedMember, setSelectedMember] = useState<{ id: string; name: string } | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [productForm, setProductForm] = useState<ProductForm>(emptyForm)
  const [voidTarget, setVoidTarget] = useState<ProductSaleRecord | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [report, setReport] = useState(initialReport)
  const [range, setRange] = useState(initialReport.days)
  const [pendingReport, startReport] = useTransition()
  const {
    result: catalogPageData,
    query: catalogQueryState,
    pending: catalogPending,
    patch: patchCatalog,
    setPage: setCatalogPage,
    setSort: setCatalogSort,
    reload: reloadCatalog,
  } = usePagedTable<ProductRecord, ProductTableQuery>(initialCatalog, listProducts, { page: 1, pageSize: initialCatalog.pageSize, sort: 'name', direction: 'asc', search: '', stock: 'all' })
  const {
    result: salesPageData,
    query: salesQuery,
    pending: salesPending,
    patch: patchSales,
    setPage: setSalesPage,
    setSort: setSalesSort,
    reload: reloadSales,
  } = usePagedTable<ProductSaleRecord, SaleTableQuery>(initialSales, listProductSales, { page: 1, pageSize: initialSales.pageSize, sort: 'createdAt', direction: 'desc', search: '', voided: '' })
  const catalogQuery = catalogQueryState.search ?? ''
  const catalogFilter = (catalogQueryState.stock ?? 'all') as CatalogFilter

  const currency = overview.currency || 'PEN'
  const money = (value: number) => new Intl.NumberFormat('es-PE', {
    style: 'currency', currency, maximumFractionDigits: 2,
  }).format(value)

  useEffect(() => {
    setReport(initialReport)
  }, [initialReport])

  useEffect(() => {
    if (selectedMember || memberQuery.trim().length < 2) {
      setMemberResults([])
      return
    }
    let active = true
    const timer = setTimeout(async () => {
      try {
        const rows = await searchMembersForSale(memberQuery)
        if (active) setMemberResults(rows)
      } catch {
        if (active) setMemberResults([])
      }
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [memberQuery, selectedMember])

  const activeProducts = useMemo(() => overview.products.filter(product => product.isActive), [overview.products])

  const posProducts = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('es')
    return activeProducts.filter(product => !term
      || product.name.toLocaleLowerCase('es').includes(term)
      || (product.sku ?? '').toLocaleLowerCase('es').includes(term)
      || product.category.toLocaleLowerCase('es').includes(term))
  }, [activeProducts, search])


  const cartDetails = useMemo(() => cart.flatMap(line => {
    const product = overview.products.find(item => item.id === line.productId)
    return product ? [{ ...line, product, total: product.price * line.quantity }] : []
  }), [cart, overview.products])

  const cartTotal = cartDetails.reduce((total, line) => total + line.total, 0)
  const cartUnits = cartDetails.reduce((total, line) => total + line.quantity, 0)
  const reportMethodMax = Math.max(1, ...report.byMethod.map(item => item.amount))
  const reportProductMax = Math.max(1, ...report.byProduct.map(item => item.amount))
  const dailyMax = Math.max(1, ...report.daily.map(day => day.total))

  function resetFeedback() {
    setError('')
    setNotice('')
  }

  function addToCart(product: ProductRecord) {
    resetFeedback()
    if (!canManage) return
    if (product.stock <= 0) {
      setError(`${product.name} está agotado. Repón el stock antes de venderlo.`)
      return
    }
    setCart(previous => {
      const current = previous.find(line => line.productId === product.id)
      if (!current) return [...previous, { productId: product.id, quantity: 1 }]
      if (current.quantity >= product.stock) {
        setError(`${product.name} sólo tiene ${product.stock} unidades disponibles.`)
        return previous
      }
      return previous.map(line => line.productId === product.id
        ? { ...line, quantity: line.quantity + 1 }
        : line)
    })
  }

  function changeQuantity(productId: string, delta: number) {
    const product = overview.products.find(item => item.id === productId)
    setCart(previous => previous.flatMap(line => {
      if (line.productId !== productId) return [line]
      const next = line.quantity + delta
      if (next <= 0) return []
      if (product && next > product.stock) {
        setError(`${product.name} sólo tiene ${product.stock} unidades disponibles.`)
        return [line]
      }
      return [{ ...line, quantity: next }]
    }))
  }

  function removeLine(productId: string) {
    setCart(previous => previous.filter(line => line.productId !== productId))
  }

  async function submitSale() {
    if (!canManage || cart.length === 0) return
    resetFeedback()
    setBusy(true)
    try {
      await registerProductSale({
        items: cart,
        method,
        memberId: selectedMember?.id,
        note: saleNote,
      })
      setCart([])
      setSaleNote('')
      setSelectedMember(null)
      setMemberQuery('')
      setMemberResults([])
      setNotice('Venta registrada. El stock se actualizó y el efectivo ya cuenta en la caja.')
      reloadCatalog()
      reloadSales()
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos registrar la venta.')
    } finally {
      setBusy(false)
    }
  }

  function openCreate() {
    setEditingId(null)
    setProductForm(emptyForm)
    setFormOpen(true)
    resetFeedback()
  }

  function openEdit(product: ProductRecord) {
    setEditingId(product.id)
    setProductForm({
      name: product.name,
      sku: product.sku ?? '',
      category: product.category,
      price: String(product.price),
      cost: String(product.cost),
      stock: String(product.stock),
      minStock: String(product.minStock),
    })
    setFormOpen(true)
    resetFeedback()
  }

  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    resetFeedback()
    setBusy(true)
    const payload = {
      name: productForm.name,
      sku: productForm.sku,
      category: productForm.category,
      price: Number(productForm.price),
      cost: Number(productForm.cost),
      stock: Number(productForm.stock),
      minStock: Number(productForm.minStock),
    }
    try {
      if (editingId) {
        const current = overview.products.find(product => product.id === editingId)
        await updateProduct(editingId, { ...payload, isActive: current?.isActive })
        setNotice('Producto actualizado.')
      } else {
        await createProduct(payload)
        setNotice('Producto agregado al catálogo.')
      }
      setFormOpen(false)
      setEditingId(null)
      setProductForm(emptyForm)
      reloadCatalog()
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar el producto.')
    } finally {
      setBusy(false)
    }
  }

  async function toggleProduct(product: ProductRecord) {
    resetFeedback()
    setBusy(true)
    try {
      await setProductActive(product.id, !product.isActive)
      setNotice(product.isActive ? `${product.name} se archivó.` : `${product.name} volvió al catálogo.`)
      reloadCatalog()
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos actualizar el producto.')
    } finally {
      setBusy(false)
    }
  }

  async function submitVoid(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!voidTarget) return
    resetFeedback()
    setBusy(true)
    try {
      await voidProductSale(voidTarget.id, voidReason)
      setVoidTarget(null)
      setVoidReason('')
      setNotice('Venta anulada y stock repuesto.')
      reloadSales()
      reloadCatalog()
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos anular la venta.')
    } finally {
      setBusy(false)
    }
  }

  function changeRange(days: number) {
    if (days === range || pendingReport) return
    setRange(days)
    startReport(async () => {
      try {
        setReport(await getRetailReport(days))
      } catch {
        setError('No pudimos actualizar el reporte. Inténtalo de nuevo.')
      }
    })
  }

  function downloadReportCsv() {
    const rows: unknown[][] = [
      ['Reporte de ventas de tienda', `Del ${report.from} al ${report.to}`],
      ['Vendido', report.total.toFixed(2)],
      ['Costo', report.costTotal.toFixed(2)],
      ['Utilidad', report.profit.toFixed(2)],
      ['Ventas', report.count],
      ['Unidades', report.units],
      [],
      ['Método', 'Vendido'],
      ...report.byMethod.map(item => [methodLabels[item.method], item.amount.toFixed(2)]),
      [],
      ['Producto', 'Unidades', 'Vendido'],
      ...report.byProduct.map(item => [item.name, item.quantity, item.amount.toFixed(2)]),
      [],
      ['Fecha', 'Vendido', 'Ventas'],
      ...report.daily.map(day => [day.date, day.total.toFixed(2), day.count]),
    ]
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `pulso-ventas-${report.days}-dias.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  function downloadCatalogCsv() {
    const rows: unknown[][] = [
      ['Producto', 'SKU', 'Categoría', 'Precio', 'Costo', 'Margen %', 'Stock', 'Stock mínimo', 'Estado'],
      ...overview.products.map(product => [
        product.name,
        product.sku ?? '',
        product.category,
        product.price.toFixed(2),
        product.cost.toFixed(2),
        profitMargin(product.price, product.cost),
        product.stock,
        product.minStock,
        product.isActive ? stockLabels[stockState(product.stock, product.minStock)] : 'Archivado',
      ]),
    ]
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'pulso-inventario.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const feedback = (
    <>
      {notice && <div className="payment-notice" role="status"><Check size={15} />{notice}<button type="button" aria-label="Cerrar aviso" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {error && <div className="payment-error" role="alert">{error}<button type="button" aria-label="Cerrar aviso" onClick={() => setError('')}><X size={14} /></button></div>}
    </>
  )

  const lowStockBanner = overview.lowStock.length > 0 && (
    <div className="inventory-alert" role="status">
      <AlertTriangle size={16} />
      <span><strong>{overview.lowStock.length} {overview.lowStock.length === 1 ? 'producto necesita' : 'productos necesitan'} reposición.</strong> {overview.lowStock.slice(0, 3).map(product => product.name).join(', ')}{overview.lowStock.length > 3 ? '…' : ''}</span>
      <button type="button" onClick={() => { setView('catalog'); patchCatalog({ stock: 'low', page: 1 }) }}>Revisar</button>
    </div>
  )

  return (
    <section className="payment-management" aria-labelledby="inventory-title">
      <div className="member-page-heading">
        <div>
          <div className="eyebrow">TIENDA Y STOCK</div>
          <h1 id="inventory-title">Inventario y ventas</h1>
          <p>Vende productos en el mostrador, controla el stock y mira cuánto aporta la tienda.</p>
        </div>
        <div className="payment-heading-actions">
          <button type="button" className="payment-export-button" onClick={view === 'sales' ? downloadReportCsv : downloadCatalogCsv}>
            <Download size={15} />Exportar
          </button>
          {canManage && (
            <button type="button" className="add-member-button" onClick={openCreate}>
              <Plus size={16} />Nuevo producto
            </button>
          )}
        </div>
      </div>

      <div className="finance-view-tabs" role="tablist" aria-label="Vistas de inventario">
        <button type="button" role="tab" aria-selected={view === 'pos'} className={view === 'pos' ? 'active' : ''} onClick={() => setView('pos')}><ShoppingBag size={15} />Punto de venta</button>
        <button type="button" role="tab" aria-selected={view === 'catalog'} className={view === 'catalog' ? 'active' : ''} onClick={() => setView('catalog')}><Boxes size={15} />Inventario{overview.inventory.lowStockCount + overview.inventory.outOfStockCount > 0 ? <i className="tab-dot" aria-label="Hay productos por reponer" /> : null}</button>
        <button type="button" role="tab" aria-selected={view === 'sales'} className={view === 'sales' ? 'active' : ''} onClick={() => setView('sales')}><Receipt size={15} />Ventas y reportes</button>
      </div>

      {feedback}
      {lowStockBanner}

      {view === 'pos' && (
        <>
          <div className="cash-stat-grid">
            <article className="surface payment-stat payment-stat-primary"><div className="payment-stat-label">Vendido hoy <span className="payment-stat-icon"><TrendingUp size={16} /></span></div><strong>{money(overview.todayTotals.salesTotal)}</strong><small>{overview.todayTotals.salesCount} {overview.todayTotals.salesCount === 1 ? 'venta' : 'ventas'} · {overview.todayTotals.units} unidades</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Utilidad hoy <span className="payment-stat-icon"><Wallet size={16} /></span></div><strong>{money(overview.todayTotals.profit)}</strong><small>Venta menos costo de productos</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">En efectivo <span className="payment-stat-icon"><Banknote size={16} /></span></div><strong>{money(overview.todayTotals.cashTotal)}</strong><small>Ya suma al cajón del día</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Stock bajo <span className="payment-stat-icon payment-icon-warm"><AlertTriangle size={16} /></span></div><strong>{overview.inventory.lowStockCount + overview.inventory.outOfStockCount}</strong><small>{overview.inventory.lowStockCount} con stock bajo · {overview.inventory.outOfStockCount} agotados</small></article>
          </div>

          <div className="inventory-pos-grid">
            <section className="surface inventory-catalog-pane" aria-labelledby="pos-catalog-title">
              <div className="cash-card-head">
                <div><div className="eyebrow">CATÁLOGO</div><h2 id="pos-catalog-title">Elige un producto</h2></div>
                <label className="inventory-search"><Search size={15} /><input aria-label="Buscar producto" placeholder="Nombre, SKU o categoría" value={search} onChange={event => { setSearch(event.target.value) }} /></label>
              </div>
              {posProducts.length ? (
                <div className="inventory-product-grid">
                  {posProducts.map(product => {
                    const state = stockState(product.stock, product.minStock)
                    const Icon = state === 'out' ? PackageX : state === 'low' ? Package : PackageCheck
                    return (
                      <button type="button" className="inventory-product-card" key={product.id} disabled={!canManage || product.stock <= 0} onClick={() => addToCart(product)}>
                        <span className={`inventory-product-icon stock-${state}`}><Icon size={17} /></span>
                        <span className="inventory-product-name">{product.name}</span>
                        <span className="inventory-product-meta"><span className={`inventory-stock-badge stock-${state}`}>{stockLabels[state]}</span><span>{product.stock} u.</span></span>
                        <span className="inventory-product-price">{money(product.price)}</span>
                        <span className="inventory-product-add"><Plus size={13} />Agregar</span>
                      </button>
                    )
                  })}
                </div>
              ) : <div className="cash-empty-inline">No hay productos que coincidan con la búsqueda. {canManage && <button type="button" className="inventory-link-button" onClick={openCreate}>Agrega el primero</button>}</div>}
            </section>

            <aside className="surface inventory-cart" aria-labelledby="cart-title">
              <div className="cash-card-head">
                <div><div className="eyebrow">VENTA ACTUAL</div><h2 id="cart-title">Carrito</h2></div>
                <span className="cash-card-total">{money(cartTotal)}</span>
              </div>

              {cartDetails.length ? (
                <div className="inventory-cart-lines">
                  {cartDetails.map(line => (
                    <div className="inventory-cart-line" key={line.productId}>
                      <div className="inventory-cart-copy"><strong>{line.product.name}</strong><small>{money(line.product.price)} · {line.product.stock} en stock</small></div>
                      <div className="inventory-qty">
                        <button type="button" aria-label={`Quitar una unidad de ${line.product.name}`} onClick={() => changeQuantity(line.productId, -1)}><Minus size={12} /></button>
                        <span>{line.quantity}</span>
                        <button type="button" aria-label={`Agregar una unidad de ${line.product.name}`} onClick={() => changeQuantity(line.productId, 1)} disabled={line.quantity >= line.product.stock}><Plus size={12} /></button>
                      </div>
                      <strong className="inventory-cart-amount">{money(line.total)}</strong>
                      <button type="button" className="inventory-remove" aria-label={`Quitar ${line.product.name}`} onClick={() => removeLine(line.productId)}><X size={13} /></button>
                    </div>
                  ))}
                </div>
              ) : <div className="cash-empty-inline">Toca un producto del catálogo para agregarlo a la venta.</div>}

              <div className="inventory-member-block">
                <span className="inventory-field-label">Socio (opcional)</span>
                {selectedMember ? (
                  <div className="inventory-member-chip"><UserRound size={13} /><span>{selectedMember.name}</span><button type="button" aria-label="Quitar socio" onClick={() => { setSelectedMember(null); setMemberQuery('') }}><X size={12} /></button></div>
                ) : (
                  <div className="inventory-member-search">
                    <Search size={14} />
                    <input aria-label="Buscar socio para la venta" placeholder="Buscar por nombre o documento" value={memberQuery} onChange={event => setMemberQuery(event.target.value)} />
                    {memberResults.length > 0 && (
                      <div className="inventory-member-results">
                        {memberResults.map(member => (
                          <button type="button" key={member.id} onClick={() => { setSelectedMember({ id: member.id, name: member.name }); setMemberQuery(''); setMemberResults([]) }}>
                            <span>{member.name}</span><small>{member.documentNumber ?? 'Sin documento'}</small>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="inventory-method-block">
                <span className="inventory-field-label">Método de pago</span>
                <div className="inventory-method-switch" role="group" aria-label="Método de pago de la venta">
                  {(Object.keys(methodLabels) as PaymentMethod[]).map(value => {
                    const Icon = methodIcons[value]
                    return <button type="button" key={value} className={method === value ? 'active' : ''} onClick={() => setMethod(value)}><Icon size={14} />{methodLabels[value]}</button>
                  })}
                </div>
              </div>

              <label className="inventory-note-field">Nota (opcional)<input maxLength={160} value={saleNote} onChange={event => setSaleNote(event.target.value)} placeholder="Ej. entregado a recepción" /></label>

              <div className="inventory-cart-total"><div><span>{cartUnits} {cartUnits === 1 ? 'unidad' : 'unidades'}</span><strong>{money(cartTotal)}</strong></div><small>{method === 'cash' ? 'Entra al efectivo esperado de la caja.' : 'Se registra como ingreso por ' + methodLabels[method].toLowerCase() + '.'}</small></div>

              <button className="add-member-button inventory-sell-button" type="button" disabled={busy || !canManage || cart.length === 0} onClick={submitSale}>
                {busy ? 'Registrando…' : 'Registrar venta'}<Check size={15} />
              </button>
            </aside>
          </div>
        </>
      )}

      {view === 'catalog' && (
        <>
          <div className="cash-stat-grid">
            <article className="surface payment-stat payment-stat-primary"><div className="payment-stat-label">Valor del inventario <span className="payment-stat-icon"><Boxes size={16} /></span></div><strong>{money(overview.inventory.value)}</strong><small>{overview.inventory.units} unidades al costo</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Productos activos <span className="payment-stat-icon"><PackageCheck size={16} /></span></div><strong>{overview.inventory.activeCount}</strong><small>Disponibles para vender</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Stock bajo <span className="payment-stat-icon payment-icon-warm"><AlertTriangle size={16} /></span></div><strong>{overview.inventory.lowStockCount}</strong><small>En o por debajo del mínimo</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Agotados <span className="payment-stat-icon payment-icon-warm"><PackageX size={16} /></span></div><strong>{overview.inventory.outOfStockCount}</strong><small>Sin unidades disponibles</small></article>
          </div>

          {canManage && formOpen && (
            <form className="surface payment-form inventory-form" onSubmit={submitProduct}>
              <div className="payment-form-heading">
                <div><strong>{editingId ? 'Editar producto' : 'Nuevo producto'}</strong><small>{editingId ? 'Los cambios no alteran ventas ya registradas.' : 'Agrega bebidas, suplementos o merchandising.'}</small></div>
                <button type="button" className="icon-button" aria-label="Cerrar formulario" onClick={() => { setFormOpen(false); setEditingId(null) }}><X size={16} /></button>
              </div>
              <label>Nombre<input required minLength={2} maxLength={80} value={productForm.name} onChange={event => setProductForm({ ...productForm, name: event.target.value })} placeholder="Ej. Agua 625 ml" /></label>
              <label>SKU (opcional)<input maxLength={40} value={productForm.sku} onChange={event => setProductForm({ ...productForm, sku: event.target.value })} placeholder="AGUA-625" /></label>
              <label>Categoría<input maxLength={40} value={productForm.category} onChange={event => setProductForm({ ...productForm, category: event.target.value })} placeholder="Bebidas" /></label>
              <label>Precio de venta (S/)<input required type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={productForm.price} onChange={event => setProductForm({ ...productForm, price: event.target.value })} placeholder="0.00" /></label>
              <label>Costo (S/)<input required type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={productForm.cost} onChange={event => setProductForm({ ...productForm, cost: event.target.value })} placeholder="0.00" /></label>
              <label>Stock actual<input required type="number" min="0" max="100000" step="1" inputMode="numeric" value={productForm.stock} onChange={event => setProductForm({ ...productForm, stock: event.target.value })} /></label>
              <label>Stock mínimo<input required type="number" min="0" max="100000" step="1" inputMode="numeric" value={productForm.minStock} onChange={event => setProductForm({ ...productForm, minStock: event.target.value })} /></label>
              <div className="payment-form-footer"><span>El margen se calcula con el precio y el costo.</span><button className="add-member-button" type="submit" disabled={busy}>{busy ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Crear producto'}</button></div>
            </form>
          )}

          <section className="surface inventory-table-card" aria-labelledby="catalog-title">
            <div className="payment-ledger-heading">
              <div><div className="eyebrow">CATÁLOGO</div><h2 id="catalog-title">Productos y stock</h2><p>{catalogPageData.total} {catalogPageData.total === 1 ? 'producto' : 'productos'} en esta vista</p></div>
              <div className="ledger-controls">
                <label className="ledger-search"><Search size={15} /><input aria-label="Buscar en inventario" placeholder="Producto, SKU o categoría" value={catalogQuery} onChange={event => patchCatalog({ search: event.target.value })} /></label>
                <label className="ledger-status"><span className="sr-only">Filtrar stock</span><select value={catalogFilter} onChange={event => patchCatalog({ stock: event.target.value })}><option value="all">Todos</option><option value="low">Stock bajo</option><option value="out">Agotados</option><option value="archived">Archivados</option></select></label>
                <TableSort value={catalogQueryState.sort ?? 'name'} direction={catalogQueryState.direction === 'desc' ? 'desc' : 'asc'} options={PRODUCT_SORT_OPTIONS} onChange={({ value, direction }) => setCatalogSort(value, direction)} />
              </div>
            </div>

            {catalogPageData.items.length ? (
              <div className="inventory-table-wrap" aria-busy={catalogPending}>
                <div className="inventory-table-head"><span>PRODUCTO</span><span>PRECIO</span><span>COSTO</span><span>MARGEN</span><span>STOCK</span><span>ESTADO</span><span>ACCIONES</span></div>
                {catalogPageData.items.map(product => {
                  const state = stockState(product.stock, product.minStock)
                  return (
                    <div className="inventory-table-row" key={product.id}>
                      <div className="inventory-name-cell" data-label="Producto"><span className={`inventory-product-icon stock-${state}`}><Package size={15} /></span><span><strong>{product.name}</strong><small>{product.sku ? `${product.sku} · ` : ''}{product.category}</small></span></div>
                      <span data-label="Precio">{money(product.price)}</span>
                      <span data-label="Costo">{money(product.cost)}</span>
                      <span className="inventory-margin" data-label="Margen">{profitMargin(product.price, product.cost)}%</span>
                      <span className="inventory-stock-cell" data-label="Stock"><span className={`inventory-stock-badge stock-${state}`}>{stockLabels[state]}</span><small>{product.stock} u. · mín. {product.minStock}</small></span>
                      <span className={`inventory-active ${product.isActive ? 'is-active' : 'is-archived'}`} data-label="Estado">{product.isActive ? 'Activo' : 'Archivado'}</span>
                      <span className="inventory-row-actions" data-label="Acciones">
                        {canManage && <button type="button" className="payment-action" onClick={() => openEdit(product)}><Pencil size={12} />Editar</button>}
                        {canManage && <button type="button" className={product.isActive ? 'payment-action payment-action-danger' : 'payment-action'} disabled={busy} onClick={() => void toggleProduct(product)}>{product.isActive ? <><PackageX size={12} />Archivar</> : <><RotateCcw size={12} />Reactivar</>}</button>}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : <div className="cash-empty-inline">No hay productos en esta vista. {canManage && <button type="button" className="inventory-link-button" onClick={openCreate}>Agrega el primero</button>}</div>}
            <Pagination page={catalogPageData.page} pageCount={catalogPageData.pageCount} total={catalogPageData.total} pageSize={catalogPageData.pageSize} onPageChange={setCatalogPage} onPageSizeChange={pageSize => patchCatalog({ pageSize })} noun="productos" />
          </section>
        </>
      )}

      {view === 'sales' && (
        <>
          <div className="cash-section-head">
            <div>
              <div className="eyebrow">RENDIMIENTO DE TIENDA</div>
              <h2>Ventas, utilidad y productos más vendidos</h2>
              <p>La utilidad usa el costo capturado al momento de cada venta.</p>
            </div>
            <div className="cash-report-actions">
              <div className="cash-range-switch" role="group" aria-label="Rango del reporte de ventas">
                {rangeLabels.map(days => <button key={days} type="button" className={range === days ? 'active' : ''} disabled={pendingReport} onClick={() => changeRange(days)}>{days} días</button>)}
              </div>
              <button type="button" className="payment-export-button" onClick={downloadReportCsv}><Download size={15} />Exportar</button>
            </div>
          </div>

          <div className="cash-stat-grid">
            <article className="surface payment-stat payment-stat-primary"><div className="payment-stat-label">Vendido <span className="payment-stat-icon"><TrendingUp size={16} /></span></div><strong>{money(report.total)}</strong><small>{report.count} {report.count === 1 ? 'venta' : 'ventas'} · {report.units} unidades</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Utilidad <span className="payment-stat-icon"><Wallet size={16} /></span></div><strong>{money(report.profit)}</strong><small>Costo de productos {money(report.costTotal)}</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Ticket promedio <span className="payment-stat-icon"><Receipt size={16} /></span></div><strong>{money(report.count ? report.total / report.count : 0)}</strong><small>Por venta del período</small></article>
            <article className="surface payment-stat"><div className="payment-stat-label">Margen <span className="payment-stat-icon payment-icon-blue"><TrendingUp size={16} /></span></div><strong>{report.total > 0 ? `${Math.round(report.profit / report.total * 1000) / 10}%` : '0%'}</strong><small>Sobre lo vendido</small></article>
          </div>

          <div className="cash-report-grid">
            <section className="surface cash-breakdown-card">
              <div className="cash-card-head"><div><div className="eyebrow">POR MÉTODO</div><h2>Cómo pagaron</h2></div><span className="cash-card-total">{money(report.total)}</span></div>
              <div className="cash-method-list">
                {report.byMethod.map(item => {
                  const Icon = methodIcons[item.method]
                  return <div className="cash-method-row" key={item.method}><span className={`payment-method-icon method-${item.method}`}><Icon size={15} /></span><span className="cash-method-copy"><strong>{methodLabels[item.method]}</strong><small>{item.count} {item.count === 1 ? 'venta' : 'ventas'}</small></span><span className="cash-method-bar"><i style={{ width: `${item.amount / reportMethodMax * 100}%` }} /></span><strong className="cash-method-amount">{money(item.amount)}</strong></div>
                })}
              </div>
            </section>

            <section className="surface cash-breakdown-card">
              <div className="cash-card-head"><div><div className="eyebrow">MÁS VENDIDOS</div><h2>Top productos</h2></div></div>
              {report.byProduct.length ? <div className="cash-method-list">{report.byProduct.map(item => <div className="cash-method-row" key={item.name}><span className="cash-plan-dot" /><span className="cash-method-copy"><strong>{item.name}</strong><small>{item.quantity} unidades</small></span><span className="cash-method-bar"><i style={{ width: `${item.amount / reportProductMax * 100}%` }} /></span><strong className="cash-method-amount">{money(item.amount)}</strong></div>)}</div> : <div className="cash-empty-inline">Aún no hay ventas en este período.</div>}
            </section>
          </div>

          <section className="surface inventory-table-card" aria-labelledby="sales-history-title">
            <div className="payment-ledger-heading">
              <div><div className="eyebrow">HISTORIAL</div><h2 id="sales-history-title">Ventas recientes</h2><p>Las anulaciones reponen el stock y salen de los reportes.</p></div>
              <div className="inventory-daily-mini" role="img" aria-label={`Ventas diarias: ${report.daily.map(day => `${day.date}, ${money(day.total)}`).join('; ')}`}>
                {report.daily.slice(-14).map(day => <span key={day.date} title={`${formatDay(day.date)} · ${money(day.total)}`} style={{ height: `${Math.max(day.total ? 6 : 0, day.total / dailyMax * 100)}%` }} />)}
              </div>
            </div>

            {voidTarget && canManage && (
              <form className="payment-panel inventory-void-panel" onSubmit={submitVoid}>
                <div className="payment-panel-head">
                  <strong>Anular venta de {money(voidTarget.total)}</strong>
                  <span>Se repone el stock de sus productos y la venta deja de contar en caja y reportes.</span>
                </div>
                <label className="payment-panel-wide">Motivo (opcional)<input maxLength={200} value={voidReason} onChange={event => setVoidReason(event.target.value)} placeholder="Ej. cobro duplicado o devolución" /></label>
                <div className="payment-panel-actions">
                  <button type="button" className="payment-action" onClick={() => { setVoidTarget(null); setVoidReason('') }}>Cerrar</button>
                  <button className="add-member-button payment-danger-button" disabled={busy} type="submit">{busy ? 'Anulando…' : 'Confirmar anulación'}</button>
                </div>
              </form>
            )}

            <div className="ledger-controls inventory-sales-controls">
              <label className="ledger-search"><Search size={15} /><input aria-label="Buscar ventas" placeholder="Socio o motivo de anulación" value={salesQuery.search ?? ''} onChange={event => patchSales({ search: event.target.value })} /></label>
              <label className="ledger-status"><span className="sr-only">Filtrar ventas</span><select value={salesQuery.voided || 'all'} onChange={event => patchSales({ voided: event.target.value === 'all' ? '' : event.target.value })}><option value="all">Todas las ventas</option><option value="active">Vigentes</option><option value="voided">Anuladas</option></select><ChevronDown size={13} /></label>
              <TableSort value={salesQuery.sort ?? 'createdAt'} direction={salesQuery.direction === 'desc' ? 'desc' : 'asc'} options={SALE_SORT_OPTIONS} onChange={({ value, direction }) => setSalesSort(value, direction)} />
            </div>
            {salesPageData.items.length ? (
              <div className="inventory-sales-wrap" aria-busy={salesPending}>
                <div className="inventory-sales-head"><span>FECHA</span><span>PRODUCTOS</span><span>MÉTODO</span><span>ESTADO</span><span>IMPORTE</span><span>ACCIONES</span></div>
                {salesPageData.items.map(sale => {
                  const Icon = methodIcons[sale.method]
                  const units = sale.items.reduce((total, item) => total + item.quantity, 0)
                  return (
                    <div className="inventory-sales-row" key={sale.id}>
                      <span className="inventory-sale-date" data-label="Fecha">{formatDateTime(sale.createdAt)}</span>
                      <span className="inventory-sale-items" data-label="Productos"><strong>{sale.items.map(item => `${item.quantity}× ${item.name}`).join(', ') || 'Sin detalle'}</strong><small>{sale.memberName ? `Socio: ${sale.memberName} · ` : ''}{units} {units === 1 ? 'unidad' : 'unidades'}{sale.voidReason ? ` · ${sale.voidReason}` : ''}</small></span>
                      <span className="inventory-sale-method" data-label="Método"><span className={`payment-method-icon method-${sale.method}`}><Icon size={13} /></span>{methodLabels[sale.method]}</span>
                      <span className={`payment-status ${sale.voidedAt ? 'status-voided' : 'status-paid'}`} data-label="Estado"><i />{sale.voidedAt ? 'Anulada' : 'Completada'}</span>
                      <span className="payment-amount" data-label="Importe"><strong>{money(sale.total)}</strong><small>Utilidad {money(sale.profit)}</small></span>
                      <span className="payment-row-actions" data-label="Acciones">
                        {canManage && !sale.voidedAt ? <button type="button" className="payment-action payment-action-danger" disabled={busy} onClick={() => { setVoidTarget(sale); setVoidReason('') }}><X size={12} />Anular</button> : <span className="payment-row-muted">Sin acciones</span>}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : <div className="cash-empty-inline">Todavía no hay ventas registradas. Empieza desde la pestaña Punto de venta.</div>}
            <Pagination page={salesPageData.page} pageCount={salesPageData.pageCount} total={salesPageData.total} pageSize={salesPageData.pageSize} onPageChange={setSalesPage} onPageSizeChange={pageSize => patchSales({ pageSize })} noun="ventas" />
          </section>
        </>
      )}
    </section>
  )
}
