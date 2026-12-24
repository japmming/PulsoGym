'use client'

import { useState, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight, Ban, Banknote, CalendarDays, Check, ChevronDown, Clock3, CreditCard, Download, Pencil, Plus, Search, Smartphone, Wallet, X } from 'lucide-react'
import { createPayment, getPayments, listPayments, markPaymentPaid, recordPartialPayment, updatePayment, voidPayment, type PaymentStats, type PaymentTableQuery } from '@/app/actions/payments'
import CashReports from '@/components/cash-reports'
import type { CashSessionRecord, CollectionReport, FinanceOverview } from '@/app/actions/cash'
import type { GymMemberRecord } from '@/app/actions/gym-members'
import type { MembershipPlan } from '@/app/actions/memberships'
import type { PaymentMethod, PaymentRecord, PaymentStatus } from '@/lib/payment-types'
import Pagination, { TableSort, type SortOption } from '@/components/pagination'
import { usePagedTable } from '@/components/use-paged-table'
import type { TableResult } from '@/lib/pagination'

type Props = {
  initialTable: TableResult<PaymentRecord>
  stats: PaymentStats
  members: GymMemberRecord[]
  plans: MembershipPlan[]
  overview: FinanceOverview
  report: CollectionReport
  initialSessionsTable: TableResult<CashSessionRecord>
  initialDailyTable: TableResult<{ date: string; collected: number; invoiced: number }>
  canManage?: boolean
}

const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'createdAt', label: 'Más recientes' },
  { value: 'amount', label: 'Importe' },
  { value: 'memberName', label: 'Socio' },
  { value: 'dueDate', label: 'Vencimiento' },
  { value: 'status', label: 'Estado' },
]
type FormState = { memberId: string; description: string; amount: string; method: PaymentMethod; status: 'paid' | 'pending'; dueDate: string; planId: string; startsOn: string }
type PanelMode = 'abono' | 'edit' | 'void'
type Panel = { id: string; mode: PanelMode } | null
type FinanceView = 'movimientos' | 'caja' | 'reportes'

const todayInLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date())

const methodLabels: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  yape: 'Yape / Plin',
  transfer: 'Transferencia',
  card: 'Tarjeta',
}
const statusLabels: Record<PaymentStatus, string> = {
  paid: 'Pagado',
  pending: 'Pendiente',
  overdue: 'Vencido',
  voided: 'Anulado',
  refunded: 'Reembolsado',
}
const paymentIcons: Record<PaymentMethod, typeof Banknote> = {
  cash: Banknote,
  yape: Smartphone,
  transfer: ArrowDownLeft,
  card: CreditCard,
}

const soles = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN', maximumFractionDigits: 2 })
const shortDate = new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Lima' })

function formatDate(value: string | null) {
  if (!value) return '—'
  const date = value.length === 10 ? new Date(`${value}T12:00:00`) : new Date(value)
  return shortDate.format(date).replace('.', '')
}

export default function PaymentManagement({ initialTable, stats, members, plans, overview, report, initialSessionsTable, initialDailyTable, canManage = true }: Props) {
  const [view, setView] = useState<FinanceView>('movimientos')
  const [showForm, setShowForm] = useState(false)
  const {
    result: pageData,
    query,
    pending,
    patch,
    setPage,
    setSort,
    reload,
  } = usePagedTable<PaymentRecord, PaymentTableQuery>(initialTable, listPayments, { page: 1, pageSize: initialTable.pageSize, sort: 'createdAt', direction: 'desc', search: '', status: '' })
  const statusFilter = query.status || 'Todos'
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [collectingId, setCollectingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>({ memberId: '', description: '', amount: '', method: 'yape', status: 'paid', dueDate: '', planId: '', startsOn: todayInLima() })
  const [panel, setPanel] = useState<Panel>(null)
  const [abonoForm, setAbonoForm] = useState({ amount: '', method: 'yape' as PaymentMethod, note: '' })
  const [editForm, setEditForm] = useState({ description: '', amount: '', method: 'yape' as PaymentMethod, dueDate: '' })
  const [voidReason, setVoidReason] = useState('')

  const monthlyRevenue = overview.monthlyCollected
  const highestMonth = Math.max(...monthlyRevenue.map((month) => month.amount), 1)
  const paidThisMonth = overview.collectedThisMonth
  const { outstandingCount, pendingTotal, partialCount, overdueCount, averageTicket } = stats

  function resetFeedback() {
    setError('')
    setNotice('')
  }

  function openPanel(payment: PaymentRecord, mode: PanelMode) {
    resetFeedback()
    setPanel({ id: payment.id, mode })
    if (mode === 'abono') setAbonoForm({ amount: '', method: payment.method, note: '' })
    if (mode === 'edit') setEditForm({ description: payment.description, amount: String(payment.amount), method: payment.method, dueDate: payment.dueDate ?? '' })
    if (mode === 'void') setVoidReason('')
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setIsSaving(true)

    try {
      const payment = await createPayment({ ...form, planId: form.planId || null, startsOn: form.planId ? form.startsOn : null, amount: Number(form.amount) })
      reload()
      setForm({ memberId: '', description: '', amount: '', method: 'yape', status: 'paid', dueDate: '', planId: '', startsOn: todayInLima() })
      setShowForm(false)
      setNotice(payment.membershipId ? 'Pago registrado y membresía activada.' : payment.status === 'paid' ? 'Pago registrado correctamente.' : 'Cuenta pendiente agregada a la cobranza.')
    } catch {
      setError('No pudimos guardar el pago. Revisa los datos e inténtalo de nuevo.')
    } finally {
      setIsSaving(false)
    }
  }

  async function collectPayment(payment: PaymentRecord) {
    setError('')
    setNotice('')
    setCollectingId(payment.id)
    try {
      const updated = await markPaymentPaid(payment.id)
      reload()
      setPanel(null)
      setNotice(updated.membershipId ? 'Cobro confirmado y renovación activada.' : 'Cobro registrado. La cuenta quedó al día.')
    } catch {
      setError('No pudimos actualizar este cobro. Inténtalo nuevamente.')
    } finally {
      setCollectingId(null)
    }
  }

  async function submitAbono(event: FormEvent<HTMLFormElement>, payment: PaymentRecord) {
    event.preventDefault()
    setError('')
    setNotice('')
    setIsSaving(true)
    try {
      const updated = await recordPartialPayment(payment.id, {
        amount: Number(abonoForm.amount),
        method: abonoForm.method,
        note: abonoForm.note,
      })
      reload()
      setPanel(null)
      setNotice(updated.status === 'paid'
        ? `Cobro completado${updated.membershipId ? ' y membresía activada' : ''}. Pagado ${soles.format(updated.amountPaid)} de ${soles.format(updated.amount)}.`
        : `Abono registrado. Queda un saldo de ${soles.format(updated.balance)}.`)
    } catch {
      setError('No pudimos registrar el abono. Verifica el importe e inténtalo de nuevo.')
    } finally {
      setIsSaving(false)
    }
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>, payment: PaymentRecord) {
    event.preventDefault()
    setError('')
    setNotice('')
    setIsSaving(true)
    try {
      const updated = await updatePayment(payment.id, {
        description: editForm.description,
        amount: Number(editForm.amount),
        method: editForm.method,
        dueDate: editForm.dueDate,
      })
      reload()
      setPanel(null)
      setNotice('Cobro corregido. El cambio quedó registrado en la auditoría.')
    } catch {
      setError('No pudimos corregir el cobro. Revisa los datos e inténtalo de nuevo.')
    } finally {
      setIsSaving(false)
    }
  }

  async function submitVoid(event: FormEvent<HTMLFormElement>, payment: PaymentRecord) {
    event.preventDefault()
    setError('')
    setNotice('')
    setIsSaving(true)
    try {
      const updated = await voidPayment(payment.id, voidReason)
      reload()
      setPanel(null)
      setNotice(updated.membershipId
        ? 'Cobro anulado. La membresía asociada también fue cancelada para retirar el acceso.'
        : 'Cobro anulado. El historial se conserva para auditoría.')
    } catch (caught) {
      setError(caught instanceof Error && caught.message
        ? caught.message
        : 'No pudimos anular el cobro. Inténtalo nuevamente.')
    } finally {
      setIsSaving(false)
    }
  }

  async function downloadCsv() {
    setExporting(true)
    try {
      const all = await getPayments()
      const search = (query.search ?? '').trim().toLocaleLowerCase('es')
      const exportRows = all.filter(payment => {
        const matchesSearch = !search || `${payment.memberName} ${payment.description} ${payment.reference ?? ''} ${payment.voidReason ?? ''}`.toLocaleLowerCase('es').includes(search)
        return matchesSearch && (statusFilter === 'Todos' || payment.status === statusFilter)
      })
      const rows = [
        ['Fecha', 'Socio', 'Plan', 'Renovación', 'Concepto', 'Método', 'Estado', 'Importe', 'Abonado', 'Saldo', 'Referencia', 'Motivo de anulación'],
        ...exportRows.map((payment) => [
          formatDate(payment.voidedAt ?? payment.paidAt ?? payment.createdAt),
          payment.memberName,
          plans.find((plan) => plan.id === payment.planId)?.name ?? '',
          payment.planId ? (payment.membershipId ? 'Activada' : 'Pendiente') : '',
          payment.description,
          methodLabels[payment.method],
          statusLabels[payment.status],
          payment.amount.toFixed(2),
          payment.amountPaid.toFixed(2),
          payment.balance.toFixed(2),
          payment.reference ?? '',
          payment.voidReason ?? '',
        ]),
      ]
      const csv = rows.map((row) => row.map((cell) => {
        const value = String(cell)
        const startsWithFormula = ['=', '+', '-', '@', String.fromCharCode(9), String.fromCharCode(13)].some((prefix) => value.startsWith(prefix))
        const safeValue = startsWithFormula ? `'${value}` : value
        return `"${safeValue.replaceAll('"', '""')}"`
      }).join(',')).join('\n')
      const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'pulso-pagos.csv'
      link.click()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  return (
    <section className="payment-management" aria-labelledby="payments-title">
      <div className="member-page-heading">
        <div>
          <div className="eyebrow">CONTROL DE INGRESOS</div>
          <h1 id="payments-title">Pagos y cobros</h1>
          <p>Registra ingresos, abona saldos, corrige errores y mantén las cuentas al día.</p>
        </div>
        <div className="payment-heading-actions">
          {view === 'movimientos' && <>
            <button type="button" className="payment-export-button" onClick={downloadCsv} disabled={!pageData.total || exporting}>{exporting ? 'Exportando…' : 'Exportar'}<Download size={15} /></button>
            {canManage && <button type="button" className="add-member-button" onClick={() => { setShowForm((value) => !value); setError('') }}>
              {showForm ? <X size={16} /> : <Plus size={16} />}{showForm ? 'Cancelar' : 'Registrar pago'}
            </button>}
          </>}
        </div>
      </div>

      <div className="finance-view-tabs" role="tablist" aria-label="Vistas de finanzas">
        <button type="button" role="tab" aria-selected={view === 'movimientos'} className={view === 'movimientos' ? 'active' : ''} onClick={() => setView('movimientos')}><Wallet size={15} />Movimientos</button>
        <button type="button" role="tab" aria-selected={view === 'caja'} className={view === 'caja' ? 'active' : ''} onClick={() => setView('caja')}><Banknote size={15} />Caja del día{overview.openSession ? <i className="tab-dot" aria-label="Caja abierta" /> : null}</button>
        <button type="button" role="tab" aria-selected={view === 'reportes'} className={view === 'reportes' ? 'active' : ''} onClick={() => setView('reportes')}><CalendarDays size={15} />Reportes</button>
      </div>

      {view !== 'movimientos' ? (
        <CashReports overview={overview} initialReport={report} initialSessionsTable={initialSessionsTable} initialDailyTable={initialDailyTable} canManage={canManage} mode={view === 'caja' ? 'cash' : 'reports'} />
      ) : <>
      {notice && <div className="payment-notice" role="status"><Check size={15} />{notice}<button type="button" aria-label="Cerrar aviso" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {error && <div className="payment-error" role="alert">{error}<button type="button" aria-label="Cerrar aviso" onClick={() => setError('')}><X size={14} /></button></div>}

      <div className="payment-stats">
        <article className="surface payment-stat payment-stat-primary"><div className="payment-stat-label">Ingresos cobrados <span className="payment-stat-icon"><ArrowDownLeft size={16} /></span></div><strong>{soles.format(paidThisMonth)}</strong><small>Este mes · cobros y ventas confirmados</small></article>
        <article className="surface payment-stat"><div className="payment-stat-label">Por cobrar <span className="payment-stat-icon payment-icon-warm"><Clock3 size={16} /></span></div><strong>{soles.format(pendingTotal)}</strong><small>{outstandingCount} {outstandingCount === 1 ? 'cuenta abierta' : 'cuentas abiertas'}{partialCount ? ` · ${partialCount} con abono` : ''}</small></article>
        <article className="surface payment-stat"><div className="payment-stat-label">Ticket promedio <span className="payment-stat-icon payment-icon-blue"><Wallet size={16} /></span></div><strong>{soles.format(averageTicket)}</strong><small>Por cobro de membresía</small></article>
        <article className="surface payment-stat"><div className="payment-stat-label">Vencidos <span className="payment-stat-icon payment-icon-warm"><CalendarDays size={16} /></span></div><strong>{overdueCount}</strong><small>Requieren seguimiento</small></article>
      </div>

      {canManage && showForm && (
        <form className="surface payment-form" onSubmit={submitPayment}>
          <div className="payment-form-heading"><div><strong>Nuevo movimiento</strong><small>Registra un pago recibido o una cuenta pendiente.</small></div><button type="button" className="icon-button" aria-label="Cerrar formulario" onClick={() => setShowForm(false)}><X size={16} /></button></div>
          <label>Socio<select required value={form.memberId} onChange={(event) => setForm({ ...form, memberId: event.target.value })}><option value="">Selecciona un socio</option>{members.map((member) => <option key={member.id} value={member.id}>{member.name}{member.status === 'Vencido' ? ' · Vencido' : ''}</option>)}</select></label>
          <label>Plan o renovación<select value={form.planId} onChange={(event) => { const plan = plans.find((item) => item.id === event.target.value); setForm({ ...form, planId: event.target.value, description: plan?.name ?? '', amount: plan ? String(plan.price) : '' }) }}><option value="">Pago general</option>{plans.filter((plan) => plan.isActive).map((plan) => <option key={plan.id} value={plan.id} disabled={plan.price <= 0}>{plan.name} · {plan.price <= 0 ? 'Sin costo' : soles.format(plan.price)}</option>)}</select></label>
          {!form.planId && <label>Concepto<input required maxLength={160} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Ej. Inscripción o accesorio" /></label>}
          <label>Importe (S/) <input required type="number" min="0.01" max="1000000" step="0.01" inputMode="decimal" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} readOnly={Boolean(form.planId)} placeholder="0.00" /></label>
          {form.planId && <label>Inicio de membresía<input required type="date" value={form.startsOn} onChange={(event) => setForm({ ...form, startsOn: event.target.value })} /></label>}
          <label>Método de pago<select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value as PaymentMethod })}><option value="yape">Yape / Plin</option><option value="cash">Efectivo</option><option value="transfer">Transferencia</option><option value="card">Tarjeta</option></select></label>
          <label>Estado<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as FormState['status'] })}><option value="paid">Pagado</option><option value="pending">Pendiente de cobro</option></select></label>
          <label>Fecha límite<input type="date" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} /></label>
          {members.length === 0 && <p className="payment-empty-note" role="status">Registra primero un socio para vincular el cobro.</p>}
          <div className="payment-form-footer"><span>Moneda: soles peruanos (PEN)</span><button className="add-member-button" type="submit" disabled={isSaving || members.length === 0}>{isSaving ? 'Guardando…' : 'Guardar movimiento'}<ArrowUpRight size={15} /></button></div>
        </form>
      )}

      <div className="payment-content-grid">
        <section className="surface revenue-chart-card" aria-labelledby="revenue-chart-title">
          <div className="section-head"><div><div className="eyebrow">FLUJO DE INGRESOS</div><h2 id="revenue-chart-title">Ingresos recientes</h2><p>Cobros y ventas · últimos seis meses</p></div><span className="revenue-legend"><i /> Cobrado</span></div>
          <div className="revenue-chart" role="img" aria-label={`Ingresos por mes: ${monthlyRevenue.map((month) => `${month.label}, ${soles.format(month.amount)}`).join('; ')}`}>
            {monthlyRevenue.map((month) => <div className="revenue-month" key={month.key}><span className="revenue-bar-value">{month.amount ? soles.format(month.amount) : ''}</span><div className="revenue-bar-track"><span style={{ height: `${Math.max(month.amount ? 8 : 0, month.amount / highestMonth * 100)}%` }} /></div><span className="revenue-month-label">{month.label}</span></div>)}
          </div>
        </section>
        <aside className="surface collection-card"><div className="eyebrow">SEGUIMIENTO</div><h2>Por cobrar</h2><p>El dinero pendiente no se pierde de vista.</p><div className="collection-total"><strong>{soles.format(pendingTotal)}</strong><span>{outstandingCount} {outstandingCount === 1 ? 'socio' : 'socios'}</span></div><div className="collection-divider" /><div className="collection-foot"><span className={overdueCount ? 'collection-warning-dot' : 'collection-ok-dot'} /><span>{overdueCount ? `${overdueCount} vencido${overdueCount === 1 ? '' : 's'} para revisar` : 'Todo al día, sin vencimientos'}</span></div></aside>
      </div>

      <section className="surface payment-ledger" aria-labelledby="ledger-title">
        <div className="payment-ledger-heading"><div><div className="eyebrow">MOVIMIENTOS</div><h2 id="ledger-title">Historial de pagos</h2><p>{pageData.total} {pageData.total === 1 ? 'movimiento registrado' : 'movimientos registrados'}</p></div><div className="ledger-controls"><label className="ledger-search"><Search size={15} /><input aria-label="Buscar pagos" placeholder="Socio, referencia o motivo" value={query.search ?? ''} onChange={(event) => patch({ search: event.target.value })} /></label><label className="ledger-status"><span className="sr-only">Filtrar por estado</span><select value={statusFilter} onChange={(event) => patch({ status: event.target.value })}><option value="Todos">Todos los estados</option><option value="paid">Pagados</option><option value="pending">Pendientes</option><option value="overdue">Vencidos</option><option value="voided">Anulados</option><option value="refunded">Reembolsados</option></select><ChevronDown size={13} /></label><TableSort value={query.sort ?? 'createdAt'} direction={query.direction === 'desc' ? 'desc' : 'asc'} options={SORT_OPTIONS} onChange={({ value, direction }) => setSort(value, direction)} /></div></div>
        {pageData.items.length ? <div className="payment-table-wrap" aria-busy={pending}><div className="payment-table-head"><span>SOCIO / CONCEPTO</span><span>FECHA</span><span>MÉTODO</span><span>ESTADO</span><span>IMPORTE</span><span>ACCIONES</span></div>{pageData.items.map((payment) => {
          const Icon = paymentIcons[payment.method]
          const open = payment.status === 'pending' || payment.status === 'overdue'
          const currentPanel = panel?.id === payment.id ? panel.mode : null
          const partial = payment.amountPaid > 0 && payment.balance > 0
          // Igual que el servidor: un cobro con abonos o con membresía ya
          // activada no se corrige; se anula y se registra uno nuevo.
          const editable = payment.amountPaid === 0 && !payment.membershipId
          return (
            <div className="payment-ledger-item" key={payment.id}>
              <article className="payment-row">
                <div className="payment-person" data-label="Socio"><span className={`payment-method-icon method-${payment.method}`}><Icon size={16} /></span><span><strong>{payment.memberName}</strong><small>{payment.description}{payment.planId ? ` · ${payment.membershipId ? 'Renovación activada' : 'Renovación pendiente'}` : ''} · {payment.reference}{payment.voidReason ? ` · ${payment.voidReason}` : ''}</small>{partial && <small className="payment-partial-note">Abonado {soles.format(payment.amountPaid)} · Saldo {soles.format(payment.balance)}</small>}</span></div>
                <span className="payment-date" data-label="Fecha">{formatDate(payment.voidedAt ?? payment.paidAt ?? payment.dueDate ?? payment.createdAt)}</span>
                <span className="payment-method-name" data-label="Método">{methodLabels[payment.method]}</span>
                <span className={`payment-status status-${payment.status}`} data-label="Estado"><i />{statusLabels[payment.status]}</span>
                <span className="payment-amount" data-label="Monto"><strong>{soles.format(payment.amount)}</strong>{partial && <small>Saldo {soles.format(payment.balance)}</small>}</span>
                <span className="payment-row-actions" data-label="Acciones">
                  {canManage && open && (
                    <>
                      <button type="button" className="collect-button" disabled={collectingId === payment.id || isSaving} onClick={() => void collectPayment(payment)}><Check size={13} />{collectingId === payment.id ? 'Guardando…' : partial ? 'Cobrar saldo' : 'Cobrar'}</button>
                      <button type="button" className="payment-action" disabled={isSaving} onClick={() => openPanel(payment, 'abono')}><Wallet size={12} />Abonar</button>
                      {editable && <button type="button" className="payment-action" disabled={isSaving} onClick={() => openPanel(payment, 'edit')}><Pencil size={12} />Editar</button>}
                    </>
                  )}
                  {canManage && payment.status === 'paid' && (
                    <button type="button" className="payment-action payment-action-danger" disabled={isSaving} onClick={() => openPanel(payment, 'void')}><Ban size={12} />Anular</button>
                  )}
                  {(payment.status === 'voided' || payment.status === 'refunded' || !canManage) && <span className="payment-row-muted">Sin acciones</span>}
                </span>
              </article>

              {currentPanel === 'abono' && (
                <form className="payment-panel" onSubmit={(event) => void submitAbono(event, payment)}>
                  <div className="payment-panel-head">
                    <strong>Registrar abono</strong>
                    <span>Saldo pendiente: {soles.format(payment.balance)}. El cobro se completa cuando cubras el total.</span>
                  </div>
                  <label>Importe (S/)<input required type="number" min="0.01" max={payment.balance} step="0.01" inputMode="decimal" value={abonoForm.amount} onChange={(event) => setAbonoForm({ ...abonoForm, amount: event.target.value })} placeholder={payment.balance.toFixed(2)} /></label>
                  <label>Método<select value={abonoForm.method} onChange={(event) => setAbonoForm({ ...abonoForm, method: event.target.value as PaymentMethod })}>{(Object.keys(methodLabels) as PaymentMethod[]).map((method) => <option value={method} key={method}>{methodLabels[method]}</option>)}</select></label>
                  <label>Nota (opcional)<input maxLength={200} value={abonoForm.note} onChange={(event) => setAbonoForm({ ...abonoForm, note: event.target.value })} placeholder="Ej. segundo depósito" /></label>
                  <div className="payment-panel-actions">
                    <button type="button" className="payment-action" onClick={() => setPanel(null)}>Cerrar</button>
                    <button className="add-member-button" disabled={isSaving} type="submit">{isSaving ? 'Registrando…' : 'Guardar abono'}</button>
                  </div>
                </form>
              )}

              {currentPanel === 'edit' && (
                <form className="payment-panel" onSubmit={(event) => void submitEdit(event, payment)}>
                  <div className="payment-panel-head">
                    <strong>Corregir cobro</strong>
                    <span>{payment.planId ? 'El concepto y el importe se conservan del plan original; puedes ajustar el método y la fecha límite.' : 'Corrige el concepto, el importe, el método o la fecha límite.'}</span>
                  </div>
                  <label>Concepto<input required maxLength={160} value={editForm.description} disabled={Boolean(payment.planId)} onChange={(event) => setEditForm({ ...editForm, description: event.target.value })} /></label>
                  <label>Importe (S/)<input required type="number" min="0.01" max="1000000" step="0.01" inputMode="decimal" value={editForm.amount} disabled={Boolean(payment.planId)} onChange={(event) => setEditForm({ ...editForm, amount: event.target.value })} /></label>
                  <label>Método<select value={editForm.method} onChange={(event) => setEditForm({ ...editForm, method: event.target.value as PaymentMethod })}>{(Object.keys(methodLabels) as PaymentMethod[]).map((method) => <option value={method} key={method}>{methodLabels[method]}</option>)}</select></label>
                  <label>Fecha límite<input type="date" value={editForm.dueDate} onChange={(event) => setEditForm({ ...editForm, dueDate: event.target.value })} /></label>
                  <div className="payment-panel-actions">
                    <button type="button" className="payment-action" onClick={() => setPanel(null)}>Cerrar</button>
                    <button className="add-member-button" disabled={isSaving} type="submit">{isSaving ? 'Guardando…' : 'Guardar cambios'}</button>
                  </div>
                </form>
              )}

              {currentPanel === 'void' && (
                <form className="payment-panel" onSubmit={(event) => void submitVoid(event, payment)}>
                  <div className="payment-panel-head">
                    <strong>Anular cobro</strong>
                    <span>Se conserva el movimiento en el historial. Si activó una membresía, también se cancelará para retirar el acceso.</span>
                  </div>
                  <label className="payment-panel-wide">Motivo (opcional)<input maxLength={240} value={voidReason} onChange={(event) => setVoidReason(event.target.value)} placeholder="Ej. cobro duplicado o devolución al socio" /></label>
                  <div className="payment-panel-actions">
                    <button type="button" className="payment-action" onClick={() => setPanel(null)}>Cerrar</button>
                    <button className="add-member-button payment-danger-button" disabled={isSaving} type="submit">{isSaving ? 'Anulando…' : 'Confirmar anulación'}</button>
                  </div>
                </form>
              )}
            </div>
          )
        })}</div> : <div className="payment-empty"><span className="payment-empty-icon"><CreditCard size={20} /></span><strong>{(query.search || statusFilter !== 'Todos') ? 'No encontramos movimientos' : 'Aún no hay pagos registrados'}</strong><p>{(query.search || statusFilter !== 'Todos') ? 'Prueba con otro nombre, referencia, motivo o estado.' : 'Registra el primer pago para empezar a ver tus ingresos aquí.'}</p>{!pageData.total && canManage && <button type="button" className="add-member-button" onClick={() => setShowForm(true)}><Plus size={15} />Registrar primer pago</button>}</div>}
        <Pagination page={pageData.page} pageCount={pageData.pageCount} total={pageData.total} pageSize={pageData.pageSize} onPageChange={setPage} onPageSizeChange={pageSize => patch({ pageSize })} noun="movimientos" />
        <div className="payment-ledger-footer"><span><span className="footer-status" />Datos privados de tu cuenta</span><span>Importes en soles peruanos</span></div>
      </section>
      </>}
    </section>
  )
}
