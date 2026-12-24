'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowDownLeft, Banknote, CalendarDays, Check, CircleAlert, Clock3, Download, FileText,
  LockKeyhole, LockOpen, Minus, Plus, Receipt, ShieldCheck, TrendingUp, Wallet, X,
} from 'lucide-react'
import {
  addCashExpense,
  closeCashSession,
  getCollectionReport,
  openCashSession,
  recordCashCheck,
  updateClosedCashSession,
  type CashSessionRecord,
  type CollectionReport,
  type FinanceOverview,
} from '@/app/actions/cash'
import { cashDifferenceState, roundMoney } from '@/lib/cash-cycle'
import type { PaymentMethod } from '@/lib/payment-types'
import Pagination, { TableSort, type SortOption } from '@/components/pagination'
import { usePagedTable } from '@/components/use-paged-table'
import type { TableResult } from '@/lib/pagination'
import { listCashSessions, listCashDaily, type CashSessionTableQuery, type CashDailyTableQuery } from '@/app/actions/cash'

type Props = {
  overview: FinanceOverview
  initialReport: CollectionReport
  initialSessionsTable: TableResult<CashSessionRecord>
  initialDailyTable: TableResult<{ date: string; collected: number; invoiced: number }>
  canManage: boolean
  mode: 'cash' | 'reports'
}

const SESSION_SORTS: readonly SortOption[] = [
  { value: 'businessDate', label: 'Fecha' },
  { value: 'expectedCash', label: 'Esperado' },
  { value: 'difference', label: 'Diferencia' },
  { value: 'status', label: 'Estado' },
]

const DAILY_SORTS: readonly SortOption[] = [
  { value: 'date', label: 'Fecha' },
  { value: 'collected', label: 'Cobrado' },
  { value: 'invoiced', label: 'Facturado' },
]

const methodLabels: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  yape: 'Yape / Plin',
  transfer: 'Transferencia',
  card: 'Tarjeta',
}

const methodIcons: Record<PaymentMethod, typeof Banknote> = {
  cash: Banknote,
  yape: Wallet,
  transfer: ArrowDownLeft,
  card: Receipt,
}

const rangeLabels = [7, 30, 90]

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

export default function CashReports({ overview, initialReport, initialSessionsTable, initialDailyTable, canManage, mode }: Props) {
  const router = useRouter()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [openingFloat, setOpeningFloat] = useState(String(overview.suggestedOpeningFloat ?? 0))
  const [openingNotes, setOpeningNotes] = useState('')
  const [expenseDescription, setExpenseDescription] = useState('')
  const [expenseAmount, setExpenseAmount] = useState('')
  const [countedCash, setCountedCash] = useState('')
  const [closeNotes, setCloseNotes] = useState('')
  const [checkCounted, setCheckCounted] = useState('')
  const [checkNotes, setCheckNotes] = useState('')
  const [editingSession, setEditingSession] = useState<CashSessionRecord | null>(null)
  const [editPin, setEditPin] = useState('')
  const [editCounted, setEditCounted] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [report, setReport] = useState(initialReport)
  const [range, setRange] = useState(initialReport.days)
  const [pendingReport, startReport] = useTransition()
  const {
    result: historyPageData,
    query: historyQuery,
    patch: patchHistory,
    setPage: setHistoryPage,
    setSort: setHistorySort,
    reload: reloadHistory,
  } = usePagedTable<CashSessionRecord, CashSessionTableQuery>(initialSessionsTable, listCashSessions, { page: 1, pageSize: initialSessionsTable.pageSize, sort: 'businessDate', direction: 'desc', search: '' })
  const {
    result: dailyPageData,
    query: dailyQuery,
    patch: patchDaily,
    setPage: setDailyPage,
    setSort: setDailySort,
    reload: reloadDaily,
  } = usePagedTable<{ date: string; collected: number; invoiced: number }, CashDailyTableQuery>(initialDailyTable, listCashDaily, { page: 1, pageSize: initialDailyTable.pageSize, sort: 'date', direction: 'desc', search: '', days: initialReport.days })
  const currency = overview.currency || 'PEN'
  const money = (value: number) => new Intl.NumberFormat('es-PE', {
    style: 'currency', currency, maximumFractionDigits: 2,
  }).format(value)

  const session = overview.openSession
  const todaySession = overview.recentSessions
    .filter(item => item.businessDate === overview.today && item.status === 'closed')
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))[0] ?? null
  const expected = session?.expectedCash ?? overview.todayTotals.expectedCash
  const counted = countedCash === '' ? null : Number(countedCash)
  const previewDifference = counted === null || !Number.isFinite(counted) ? null : roundMoney(counted - expected)
  const previewState = previewDifference === null ? 'pending' : cashDifferenceState(previewDifference)
  const todayMethodMax = Math.max(1, ...overview.todayTotals.byMethod.map(item => item.amount))
  const reportMethodMax = Math.max(1, ...report.byMethod.map(item => item.amount))
  const reportPlanMax = Math.max(1, ...report.byPlan.map(item => item.amount))
  const agingMax = Math.max(1, ...overview.receivables.buckets.map(bucket => bucket.amount))
  const reportGap = roundMoney(report.invoiced - report.collected)
  const dailyMax = Math.max(1, ...report.daily.map(day => Math.max(day.collected, day.invoiced)))

  function resetFeedback() {
    setError('')
    setNotice('')
  }

  function refresh() {
    reloadHistory()
    reloadDaily()
    router.refresh()
  }

  async function submitOpen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    resetFeedback()
    setBusy(true)
    try {
      await openCashSession({ openingFloat: Number(openingFloat), notes: openingNotes })
      setOpeningNotes('')
      setNotice('Caja abierta. Ya puedes registrar cobros y egresos del día.')
      refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos abrir la caja.')
    } finally {
      setBusy(false)
    }
  }

  async function submitExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    resetFeedback()
    setBusy(true)
    try {
      await addCashExpense({ description: expenseDescription, amount: Number(expenseAmount) })
      setExpenseDescription('')
      setExpenseAmount('')
      setNotice('Egreso registrado y descontado del efectivo esperado.')
      refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos registrar el egreso.')
    } finally {
      setBusy(false)
    }
  }

  async function submitClose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    resetFeedback()
    setBusy(true)
    try {
      await closeCashSession({ countedCash: Number(countedCash), notes: closeNotes })
      setCountedCash('')
      setCloseNotes('')
      setNotice('Caja cerrada. El arqueo quedó guardado y el comprobante está disponible.')
      refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cerrar la caja.')
    } finally {
      setBusy(false)
    }
  }

  async function submitCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    resetFeedback()
    setBusy(true)
    try {
      await recordCashCheck({ countedCash: Number(checkCounted), notes: checkNotes })
      setCheckCounted('')
      setCheckNotes('')
      setNotice('Arqueo intermedio guardado. La caja sigue abierta.')
      refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos registrar el arqueo.')
    } finally {
      setBusy(false)
    }
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingSession) return
    resetFeedback()
    setBusy(true)
    try {
      await updateClosedCashSession({
        sessionId: editingSession.id,
        pin: editPin,
        ...(editCounted === '' ? {} : { countedCash: Number(editCounted) }),
        notes: editNotes,
      })
      setEditingSession(null)
      setEditPin('')
      setEditCounted('')
      setEditNotes('')
      setNotice('Corrección guardada y auditada con el PIN de caja.')
      refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos corregir el cierre.')
    } finally {
      setBusy(false)
    }
  }

  function changeRange(days: number) {
    if (days === range || pendingReport) return
    setRange(days)
    startReport(async () => {
      try {
        const next = await getCollectionReport(days)
        setReport(next)
        patchDaily({ days, page: 1 })
        void reloadDaily()
      } catch {
        setError('No pudimos actualizar el reporte. Inténtalo de nuevo.')
      }
    })
  }

  function downloadReportCsv() {
    const rows: unknown[][] = [
      ['Reporte de cobranza', `Del ${report.from} al ${report.to}`],
      ['Cobrado', report.collected.toFixed(2)],
      ['Facturado', report.invoiced.toFixed(2)],
      ['Brecha', reportGap.toFixed(2)],
      ['Anulaciones', report.voided.amount.toFixed(2)],
      [],
      ['Método', 'Cobrado'],
      ...report.byMethod.map(item => [methodLabels[item.method], item.amount.toFixed(2)]),
      [],
      ['Plan', 'Cobrado'],
      ...report.byPlan.map(item => [item.planName, item.amount.toFixed(2)]),
      [],
      ['Fecha', 'Cobrado', 'Facturado'],
      ...report.daily.map(day => [day.date, day.collected.toFixed(2), day.invoiced.toFixed(2)]),
    ]
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `pulso-cobranza-${report.days}-dias.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const feedback = (
    <>
      {notice && <div className="payment-notice" role="status"><Check size={15} />{notice}<button type="button" aria-label="Cerrar aviso" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {error && <div className="payment-error" role="alert">{error}<button type="button" aria-label="Cerrar aviso" onClick={() => setError('')}><X size={14} /></button></div>}
    </>
  )

  if (mode === 'reports') {
    return (
      <section className="cash-reports" aria-labelledby="reports-title">
        <div className="cash-section-head">
          <div>
            <div className="eyebrow">REPORTES DE COBRANZA</div>
            <h2 id="reports-title">Cobrado, facturado y deuda pendiente</h2>
            <p>Los abonos parciales cuentan como ingreso desde el momento en que se reciben.</p>
          </div>
          <div className="cash-report-actions">
            <div className="cash-range-switch" role="group" aria-label="Rango del reporte">
              {rangeLabels.map(days => (
                <button key={days} type="button" className={range === days ? 'active' : ''} disabled={pendingReport} onClick={() => changeRange(days)}>
                  {days} días
                </button>
              ))}
            </div>
            <button type="button" className="payment-export-button" onClick={downloadReportCsv} disabled={pendingReport}><Download size={15} />Exportar</button>
          </div>
        </div>

        {feedback}

        <div className="cash-stat-grid">
          <article className="surface payment-stat payment-stat-primary"><div className="payment-stat-label">Cobrado <span className="payment-stat-icon"><TrendingUp size={16} /></span></div><strong>{money(report.collected)}</strong><small>Del {formatDay(report.from)} al {formatDay(report.to)}{report.retailCount > 0 ? ` · ${report.retailCount} ventas de tienda` : ''}</small></article>
          <article className="surface payment-stat"><div className="payment-stat-label">Facturado <span className="payment-stat-icon payment-icon-blue"><FileText size={16} /></span></div><strong>{money(report.invoiced)}</strong><small>Cobros generados en el período</small></article>
          <article className="surface payment-stat"><div className="payment-stat-label">Brecha por cobrar <span className="payment-stat-icon payment-icon-warm"><Clock3 size={16} /></span></div><strong>{money(Math.max(0, reportGap))}</strong><small>{reportGap < 0 ? 'La cobranza superó lo facturado' : 'Facturado aún no cobrado'}</small></article>
          <article className="surface payment-stat"><div className="payment-stat-label">Anulaciones <span className="payment-stat-icon payment-icon-warm"><CircleAlert size={16} /></span></div><strong>{money(report.voided.amount)}</strong><small>{report.voided.count} {report.voided.count === 1 ? 'cobro anulado' : 'cobros anulados'}</small></article>
        </div>

        <div className="cash-report-grid">
          <section className="surface cash-breakdown-card">
            <div className="cash-card-head"><div><div className="eyebrow">POR MÉTODO</div><h2>Ingresos recibidos</h2></div><span className="cash-card-total">{money(report.collected)}</span></div>
            <div className="cash-method-list">
              {report.byMethod.map(item => {
                const Icon = methodIcons[item.method]
                return <div className="cash-method-row" key={item.method}><span className={`payment-method-icon method-${item.method}`}><Icon size={15} /></span><span className="cash-method-copy"><strong>{methodLabels[item.method]}</strong><small>{item.count} {item.count === 1 ? 'cobro' : 'cobros'}</small></span><span className="cash-method-bar"><i style={{ width: `${item.amount / reportMethodMax * 100}%` }} /></span><strong className="cash-method-amount">{money(item.amount)}</strong></div>
              })}
            </div>
            {report.retailCount > 0 && <p className="cash-card-sub">Incluye {report.retailCount} {report.retailCount === 1 ? 'venta' : 'ventas'} de tienda por {money(report.retailTotal)}.</p>}
          </section>

          <section className="surface cash-breakdown-card">
            <div className="cash-card-head"><div><div className="eyebrow">POR PLAN</div><h2>Ingresos por concepto</h2></div></div>
            {report.byPlan.length ? <div className="cash-method-list">{report.byPlan.map(item => <div className="cash-method-row" key={item.planName}><span className="cash-plan-dot" /><span className="cash-method-copy"><strong>{item.planName}</strong><small>Participación del período</small></span><span className="cash-method-bar"><i style={{ width: `${item.amount / reportPlanMax * 100}%` }} /></span><strong className="cash-method-amount">{money(item.amount)}</strong></div>)}</div> : <div className="cash-empty-inline">Aún no hay cobros en este período.</div>}
          </section>
        </div>

        <div className="cash-report-grid">
          <section className="surface cash-breakdown-card">
            <div className="cash-card-head"><div><div className="eyebrow">ANTIGÜEDAD</div><h2>Deuda pendiente</h2><p className="cash-card-sub">Saldo real por tramo de vencimiento.</p></div><span className="cash-card-total">{money(overview.receivables.total)}</span></div>
            <div className="cash-aging-list">
              {overview.receivables.buckets.map(bucket => <div className={`cash-aging-row aging-${bucket.key.replace('+', 'plus')}`} key={bucket.key}><div className="cash-aging-top"><strong>{bucket.label}</strong><span>{money(bucket.amount)}</span></div><div className="cash-aging-track"><i style={{ width: `${bucket.amount / agingMax * 100}%` }} /></div><small>{bucket.count} {bucket.count === 1 ? 'cuenta' : 'cuentas'}</small></div>)}
            </div>
            <div className="cash-aging-foot"><span><CircleAlert size={14} />{money(overview.receivables.overdueTotal)} vencido</span><span>{overview.receivables.partialCount} con abono parcial</span></div>
          </section>

          <section className="surface cash-breakdown-card">
            <div className="cash-card-head"><div><div className="eyebrow">DETALLE DIARIO</div><h2>Últimos días</h2><p className="cash-card-sub">Cobrado vs. facturado por día.</p></div><TableSort value={dailyQuery.sort ?? 'date'} direction={dailyQuery.direction === 'asc' ? 'asc' : 'desc'} options={DAILY_SORTS} onChange={({value,direction}) => setDailySort(value,direction)} /></div>
            <div className="cash-daily-chart" role="img" aria-label={`Cobranza diaria del período: ${report.daily.map(day => `${day.date}, cobrado ${money(day.collected)}, facturado ${money(day.invoiced)}`).join('; ')}`}>
              {report.daily.slice(-14).map(day => <div className="cash-daily-bar" key={day.date} title={`${formatDay(day.date)} · Cobrado ${money(day.collected)} · Facturado ${money(day.invoiced)}`}><span className="cash-daily-collected" style={{ height: `${Math.max(day.collected ? 6 : 0, day.collected / dailyMax * 100)}%` }} /><span className="cash-daily-invoiced" style={{ height: `${Math.max(day.invoiced ? 6 : 0, day.invoiced / dailyMax * 100)}%` }} /></div>)}
            </div>
            <div className="cash-daily-legend"><span><i className="legend-lime" />Cobrado</span><span><i className="legend-grey" />Facturado</span></div>
            <div className="cash-daily-table">
              <div className="cash-daily-table-head"><span>Fecha</span><span>Cobrado</span><span>Facturado</span></div>
              {dailyPageData.items.map(day => <div className="cash-daily-table-row" key={day.date}><span>{formatDay(day.date, { year: undefined })}</span><strong>{money(day.collected)}</strong><span>{money(day.invoiced)}</span></div>)}
            </div>
            <Pagination page={dailyPageData.page} pageCount={dailyPageData.pageCount} total={dailyPageData.total} pageSize={dailyPageData.pageSize} onPageChange={setDailyPage} onPageSizeChange={pageSize => patchDaily({ pageSize })} noun="días" />
          </section>
        </div>
      </section>
    )
  }

  return (
    <section className="cash-reports" aria-labelledby="cash-title">
      <div className="cash-section-head">
        <div>
          <div className="eyebrow">CAJA DIARIA</div>
          <h2 id="cash-title">Arqueo y cierre por turno</h2>
          <p>Abre un turno, registra egresos, hace arqueos intermedios y cuadra el efectivo al cerrar.</p>
        </div>
        <div className="cash-day-badge"><CalendarDays size={15} /><span>{formatDay(overview.today)}</span></div>
      </div>

      {feedback}

      <div className="cash-stat-grid">
        <article className="surface payment-stat payment-stat-primary"><div className="payment-stat-label">Cobrado hoy <span className="payment-stat-icon"><ArrowDownLeft size={16} /></span></div><strong>{money(overview.todayTotals.collectedTotal)}</strong><small>{overview.todayTotals.paymentsCount} {overview.todayTotals.paymentsCount === 1 ? 'pago' : 'pagos'}{overview.todayTotals.retailCount > 0 ? ` · ${overview.todayTotals.retailCount} ${overview.todayTotals.retailCount === 1 ? 'venta' : 'ventas'} de tienda` : ''}</small></article>
        <article className="surface payment-stat"><div className="payment-stat-label">{session ? 'Efectivo esperado' : 'Efectivo hoy'} <span className="payment-stat-icon"><Banknote size={16} /></span></div><strong>{money(expected)}</strong><small>{session ? `Fondo inicial ${money(session.openingFloat)}` : 'Aún sin caja abierta'}</small></article>
        <article className="surface payment-stat"><div className="payment-stat-label">Por cobrar <span className="payment-stat-icon payment-icon-warm"><Clock3 size={16} /></span></div><strong>{money(overview.receivables.total)}</strong><small>{overview.receivables.count} {overview.receivables.count === 1 ? 'cuenta abierta' : 'cuentas abiertas'}</small></article>
        <article className="surface payment-stat"><div className="payment-stat-label">Vencido <span className="payment-stat-icon payment-icon-warm"><CircleAlert size={16} /></span></div><strong>{money(overview.receivables.overdueTotal)}</strong><small>{overview.receivables.overdueCount} {overview.receivables.overdueCount === 1 ? 'cuenta vencida' : 'cuentas vencidas'}</small></article>
      </div>

      <div className="cash-main-grid">
        <section className="surface cash-day-card" aria-labelledby="cash-day-title">
          <div className="cash-card-head">
            <div><div className="eyebrow">{session ? `TURNO ${session.shiftNumber} ABIERTO` : todaySession ? `TURNO ${todaySession.shiftNumber} CERRADO` : 'SIN APERTURA'}</div><h2 id="cash-day-title">{session || todaySession ? formatDay((session ?? todaySession!).businessDate) : 'Abre un turno hoy'}</h2></div>
            <span className={`cash-status ${session ? 'cash-status-open' : 'cash-status-closed'}`}>{session ? <><LockOpen size={13} />Abierta</> : todaySession ? <><LockKeyhole size={13} />Cerrada</> : <><LockKeyhole size={13} />Pendiente</>}</span>
          </div>

          {session ? (
            <>
              <div className="cash-summary-grid">
                <div><span>Fondo inicial</span><strong>{money(session.openingFloat)}</strong></div>
                <div><span>Cobros en efectivo</span><strong>{money(session.cashCollected)}</strong></div>
                <div><span>· Membresías y planes</span><strong>{money(roundMoney(session.cashCollected - session.retailCash))}</strong></div>
                <div><span>· Ventas de productos</span><strong>{money(session.retailCash)}</strong></div>
                <div><span>Egresos</span><strong>− {money(session.cashExpenses)}</strong></div>
                <div><span>Efectivo esperado</span><strong>{money(expected)}</strong></div>
              </div>

              <div className="cash-expense-block">
                <div className="cash-block-title"><strong>Egresos y retiros</strong><span>{session.cashExpenses ? money(session.cashExpenses) : 'Sin movimientos'}</span></div>
                {overview.openExpenses.length > 0 && <div className="cash-expense-list">{overview.openExpenses.map(expense => <div className="cash-expense-row" key={expense.id}><span><Minus size={13} />{expense.description}</span><strong>− {money(expense.amount)}</strong></div>)}</div>}
                {canManage && <form className="cash-inline-form" onSubmit={submitExpense}>
                  <label>Descripción<input required maxLength={160} value={expenseDescription} onChange={event => setExpenseDescription(event.target.value)} placeholder="Ej. compra de agua o retiro" /></label>
                  <label>Importe (S/)<input required type="number" min="0.01" max="1000000" step="0.01" inputMode="decimal" value={expenseAmount} onChange={event => setExpenseAmount(event.target.value)} placeholder="0.00" /></label>
                  <button className="payment-action" type="submit" disabled={busy}><Plus size={13} />Registrar egreso</button>
                </form>}
              </div>

              {canManage && <form className="cash-inline-form cash-check-form" onSubmit={submitCheck}>
                <div className="cash-block-title"><strong>Arqueo intermedio</strong><span>{overview.openChecks.length ? `${overview.openChecks.length} registrado(s)` : 'Cuenta el cajón sin cerrar el turno'}</span></div>
                <label>Monto contado (S/)<input required type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={checkCounted} onChange={event => setCheckCounted(event.target.value)} placeholder={expected.toFixed(2)} /></label>
                <label>Nota (opcional)<input maxLength={240} value={checkNotes} onChange={event => setCheckNotes(event.target.value)} placeholder="Ej. revisión de media jornada" /></label>
                <button className="payment-action" type="submit" disabled={busy}><Check size={13} />Registrar arqueo</button>
                {overview.openChecks.length > 0 && <div className="cash-check-list">{overview.openChecks.map(check => <div className="cash-expense-row" key={check.id}><span>{check.notes || 'Arqueo intermedio'}</span><strong className={`cash-difference difference-${cashDifferenceState(check.difference)}`}>{check.difference > 0 ? '+' : ''}{money(check.difference)}</strong></div>)}</div>}
              </form>}

              {canManage && <form className="cash-close-form" onSubmit={submitClose}>
                <div className="cash-block-title"><strong>Cerrar caja</strong><span>Cuenta el efectivo físico y confirma el arqueo.</span></div>
                <div className="cash-close-fields">
                  <label>Monto contado (S/)<input required type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={countedCash} onChange={event => setCountedCash(event.target.value)} placeholder={expected.toFixed(2)} /></label>
                  <label>Nota del cierre (opcional)<input maxLength={240} value={closeNotes} onChange={event => setCloseNotes(event.target.value)} placeholder="Ej. faltante por vuelto" /></label>
                </div>
                <div className={`cash-difference-preview difference-${previewState}`}>
                  {previewDifference === null ? <span>Ingresa el monto contado para calcular la diferencia.</span> : <>
                    <span>{previewState === 'balanced' ? 'Cuadre exacto' : previewState === 'surplus' ? 'Sobrante' : 'Faltante'} frente a {money(expected)}</span>
                    <strong>{previewDifference > 0 ? '+' : ''}{money(previewDifference)}</strong>
                  </>}
                </div>
                <button className="add-member-button" type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Cerrar turno'}<ShieldCheck size={15} /></button>
              </form>}
            </>
          ) : todaySession?.status === 'closed' ? (
            <div className="cash-closed-summary">
              <div className="cash-closed-hero"><span className="cash-closed-icon"><ShieldCheck size={22} /></span><div><strong>Arqueo guardado</strong><p>El cierre quedó registrado con su comprobante y auditoría.</p></div></div>
              <div className="cash-summary-grid">
                <div><span>Fondo inicial</span><strong>{money(todaySession.openingFloat)}</strong></div>
                <div><span>Cobros en efectivo</span><strong>{money(todaySession.cashCollected)}</strong></div>
                <div><span>· Membresías y planes</span><strong>{money(roundMoney(todaySession.cashCollected - todaySession.retailCash))}</strong></div>
                <div><span>· Ventas de productos</span><strong>{money(todaySession.retailCash)}</strong></div>
                <div><span>Efectivo esperado</span><strong>{money(todaySession.expectedCash)}</strong></div>
                <div><span>Monto contado</span><strong>{todaySession.countedCash === null ? '—' : money(todaySession.countedCash)}</strong></div>
              </div>
              <div className={`cash-difference-preview difference-${todaySession.difference === null ? 'pending' : cashDifferenceState(todaySession.difference)}`}>
                <span>Diferencia del cierre</span>
                <strong>{todaySession.difference === null ? '—' : `${todaySession.difference > 0 ? '+' : ''}${money(todaySession.difference)}`}</strong>
              </div>
              {todaySession.notes && <p className="cash-notes">{todaySession.notes}</p>}
              <a className="payment-export-button cash-receipt-link" href={`/api/finance/cash/${todaySession.id}/receipt`} target="_blank" rel="noreferrer"><Receipt size={15} />Ver comprobante</a>
            </div>
          ) : (
            canManage ? <form className="cash-open-form" onSubmit={submitOpen}>
              <div className="cash-open-intro"><span className="cash-open-icon"><LockOpen size={20} /></span><div><strong>Apertura de caja</strong><p>Registra el fondo con el que empieza el día para poder calcular el efectivo esperado al cerrar.</p></div></div>
              <div className="cash-open-fields">
                <label>Fondo inicial (S/)<input required type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={openingFloat} onChange={event => setOpeningFloat(event.target.value)} placeholder="0.00" /></label>
                <label>Nota de apertura (opcional)<input maxLength={240} value={openingNotes} onChange={event => setOpeningNotes(event.target.value)} placeholder="Ej. cambio para vuelto" /></label>
              </div>
              <button className="add-member-button" type="submit" disabled={busy}>{busy ? 'Abriendo…' : 'Abrir caja'}<LockOpen size={15} /></button>
              <p className="cash-open-note">Puedes abrir varios turnos por día. El fondo inicial sugerido es el efectivo contado del último cierre. Para corregir un cierre guardado se requiere el PIN de caja.</p>
            </form> : <div className="cash-empty-inline">La caja aún no fue abierta. Pide a un administrador o a recepción que haga la apertura.</div>
          )}
        </section>

        <aside className="surface cash-method-card">
          <div className="cash-card-head"><div><div className="eyebrow">HOY</div><h2>Cobros por método</h2></div><span className="cash-card-total">{money(overview.todayTotals.collectedTotal)}</span></div>
          <div className="cash-method-list">
            {overview.todayTotals.byMethod.map(item => {
              const Icon = methodIcons[item.method]
              return <div className="cash-method-row" key={item.method}><span className={`payment-method-icon method-${item.method}`}><Icon size={15} /></span><span className="cash-method-copy"><strong>{methodLabels[item.method]}</strong><small>{item.count} {item.count === 1 ? 'cobro' : 'cobros'}</small></span><span className="cash-method-bar"><i style={{ width: `${item.amount / todayMethodMax * 100}%` }} /></span><strong className="cash-method-amount">{money(item.amount)}</strong></div>
            })}
          </div>
          <div className="cash-method-divider" />
          <div className="cash-method-foot"><div><span>Por cobrar</span><strong>{money(overview.receivables.total)}</strong></div><div><span>Vencido</span><strong className="cash-warm">{money(overview.receivables.overdueTotal)}</strong></div></div>
          <div className="cash-aging-mini">
            {overview.receivables.buckets.map(bucket => <div key={bucket.key}><span>{bucket.label}</span><strong>{money(bucket.amount)}</strong></div>)}
          </div>
        </aside>
      </div>

      <section className="surface cash-history" aria-labelledby="cash-history-title">
        <div className="cash-card-head"><div><div className="eyebrow">HISTORIAL</div><h2 id="cash-history-title">Cierres recientes</h2><p className="cash-card-sub">Cada cierre conserva el arqueo del día.</p></div><div className="cash-history-tools"><input className="cash-history-search" aria-label="Buscar turno" placeholder="Buscar fecha, turno o nota" value={historyQuery.search ?? ''} onChange={e => patchHistory({ search: e.target.value })} /><TableSort value={historyQuery.sort ?? 'businessDate'} direction={historyQuery.direction === 'asc' ? 'asc' : 'desc'} options={SESSION_SORTS} onChange={({value,direction}) => setHistorySort(value,direction)} /></div></div>
        {historyPageData.items.length ? <div className="cash-history-table">
          <div className="cash-history-head"><span>Fecha / turno</span><span>Estado</span><span>Esperado</span><span>Contado</span><span>Diferencia</span><span>Acciones</span></div>
          {historyPageData.items.map(item => <SessionRow key={item.id} session={item} money={money} canEdit={canManage && item.status === 'closed'} onEdit={() => { setEditingSession(item); setEditPin(''); setEditCounted(item.countedCash === null ? '' : String(item.countedCash)); setEditNotes(item.notes ?? '') }} />)}
        </div> : <div className="cash-empty-inline">Todavía no hay cierres de caja registrados.</div>}
        <Pagination page={historyPageData.page} pageCount={historyPageData.pageCount} total={historyPageData.total} pageSize={historyPageData.pageSize} onPageChange={setHistoryPage} onPageSizeChange={pageSize => patchHistory({ pageSize })} noun="turnos" />
        {editingSession && <form className="cash-edit-form" onSubmit={submitEdit}>
          <div className="cash-block-title"><strong>Corregir turno {editingSession.shiftNumber}</strong><span>Se auditará el cambio con el PIN de caja.</span></div>
          <label>PIN de caja<input required type="password" inputMode="numeric" maxLength={8} value={editPin} onChange={event => setEditPin(event.target.value)} /></label>
          <label>Monto contado (S/)<input type="number" min="0" max="1000000" step="0.01" inputMode="decimal" value={editCounted} onChange={event => setEditCounted(event.target.value)} /></label>
          <label>Nota (opcional)<input maxLength={240} value={editNotes} onChange={event => setEditNotes(event.target.value)} /></label>
          <div className="cash-edit-actions"><button type="button" className="payment-action" onClick={() => setEditingSession(null)}>Cancelar</button><button className="add-member-button" type="submit" disabled={busy || !overview.cashPinEnabled}>{busy ? 'Guardando…' : 'Guardar corrección'}</button></div>
          {!overview.cashPinEnabled && <p className="cash-open-note">Configura el PIN de caja en Configuración para poder corregir cierres.</p>}
        </form>}
      </section>
    </section>
  )
}

function SessionRow({ session, money, canEdit, onEdit }: { session: CashSessionRecord; money: (value: number) => string; canEdit?: boolean; onEdit?: () => void }) {
  const difference = session.difference
  const state = difference === null ? 'pending' : cashDifferenceState(difference)
  return <div className="cash-history-row">
    <span data-label="Turno">{formatDay(session.businessDate)} <small>Turno {session.shiftNumber}</small></span>
    <span className={`cash-status cash-status-${session.status}`} data-label="Estado">{session.status === 'open' ? 'Abierta' : 'Cerrada'}</span>
    <span data-label="Esperado">{money(session.expectedCash)}</span>
    <span data-label="Contado">{session.countedCash === null ? '—' : money(session.countedCash)}</span>
    <span className={`cash-difference difference-${state}`} data-label="Diferencia">{difference === null ? '—' : `${difference > 0 ? '+' : ''}${money(difference)}`}</span>
    <span className="cash-history-actions" data-label="Comprobante"><a className="cash-receipt-link" href={`/api/finance/cash/${session.id}/receipt`} target="_blank" rel="noreferrer"><Receipt size={13} />Ver</a>{canEdit && <button type="button" className="payment-action" onClick={onEdit}>Corregir</button>}</span>
  </div>
}





