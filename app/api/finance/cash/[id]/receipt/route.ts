import { NextResponse } from 'next/server'
import { and, eq, gte, isNull, lte, ne } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cashExpenses, cashSessions, paymentAllocations, payments, productSales } from '@/lib/db/schema'
import { getGymAccess } from '@/lib/gym-context'
import { cashDifferenceState, roundMoney } from '@/lib/cash-cycle'
import { hasPermission } from '@/lib/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const METHOD_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  yape: 'Yape / Plin',
  transfer: 'Transferencia',
  card: 'Tarjeta',
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character)
}

function formatMoney(value: number, currency: string) {
  return new Intl.NumberFormat('es-PE', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value)
}

function formatDay(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('es-PE', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone,
  }).format(new Date(`${value}T12:00:00Z`))
}

function formatDateTime(value: Date | null, timeZone: string) {
  if (!value) return 'Sin registrar'
  return new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone,
  }).format(value)
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const access = await getGymAccess()
  if (!access) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!hasPermission(access.permissions, 'finance.view')) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }

  const { id } = await params
  if (!/^[\da-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const timeZone = access.gym.timezone
  const currency = access.gym.currency
  const [session] = await db.select().from(cashSessions)
    .where(and(eq(cashSessions.id, id), eq(cashSessions.gymId, access.gymId)))
    .limit(1)
  if (!session) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const from = session.openedAt
  const to = session.closedAt ?? new Date()

  const [expenses, allocationRows, saleRows] = await Promise.all([
    db.select().from(cashExpenses)
      .where(and(eq(cashExpenses.gymId, access.gymId), eq(cashExpenses.sessionId, session.id)))
      .orderBy(cashExpenses.createdAt),
    db.select({
      amount: paymentAllocations.amount,
      method: paymentAllocations.method,
      createdAt: paymentAllocations.createdAt,
    }).from(paymentAllocations)
      .innerJoin(payments, and(eq(payments.id, paymentAllocations.paymentId), eq(payments.gymId, access.gymId)))
      .where(and(
        eq(paymentAllocations.gymId, access.gymId),
        ne(payments.status, 'voided'),
        gte(paymentAllocations.createdAt, from),
        lte(paymentAllocations.createdAt, to),
      )),
    db.select({
      total: productSales.total,
      method: productSales.method,
      createdAt: productSales.createdAt,
    }).from(productSales)
      .where(and(
        eq(productSales.gymId, access.gymId),
        isNull(productSales.voidedAt),
        gte(productSales.createdAt, from),
        lte(productSales.createdAt, to),
      )),
  ])

  const dayAllocations = allocationRows
  const daySales = saleRows
  const byMethod = new Map<string, number>()
  let cashCollected = 0
  let retailCash = 0
  let retailTotal = 0
  for (const row of dayAllocations) {
    byMethod.set(row.method, roundMoney((byMethod.get(row.method) ?? 0) + row.amount))
    if (row.method === 'cash') cashCollected = roundMoney(cashCollected + row.amount)
  }
  for (const sale of daySales) {
    byMethod.set(sale.method, roundMoney((byMethod.get(sale.method) ?? 0) + sale.total))
    retailTotal = roundMoney(retailTotal + sale.total)
    if (sale.method === 'cash') {
      cashCollected = roundMoney(cashCollected + sale.total)
      retailCash = roundMoney(retailCash + sale.total)
    }
  }
  const collectedTotal = roundMoney([...byMethod.values()].reduce((total, amount) => total + amount, 0))
  const expensesTotal = roundMoney(expenses.reduce((total, expense) => total + expense.amount, 0))
  const expected = session.status === 'closed'
    ? session.expectedCash
    : roundMoney(session.openingFloat + cashCollected - expensesTotal)
  const counted = session.countedCash
  const difference = session.difference
  const differenceState = difference === null ? 'pending' : cashDifferenceState(difference)
  const differenceLabel = difference === null
    ? 'Caja abierta'
    : differenceState === 'balanced'
      ? 'Cuadre exacto'
      : differenceState === 'surplus'
        ? 'Sobrante'
        : 'Faltante'
  const filename = `cierre-caja-${session.businessDate}-turno-${session.shiftNumber}.html`

  const methodRows = Object.keys(METHOD_LABELS).map(method => {
    const amount = byMethod.get(method) ?? 0
    return `<tr><td>${escapeHtml(METHOD_LABELS[method])}</td><td class="right">${escapeHtml(formatMoney(amount, currency))}</td></tr>`
  }).join('')

  const expenseRows = expenses.length
    ? `<table>
        <thead><tr><th>Egreso</th><th class="right">Importe</th></tr></thead>
        <tbody>${expenses.map(expense => `<tr><td>${escapeHtml(expense.description)}</td><td class="right">${escapeHtml(formatMoney(expense.amount, currency))}</td></tr>`).join('')}</tbody>
      </table>`
    : '<p class="muted">No se registraron egresos en este turno.</p>'

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cierre de caja ${escapeHtml(session.businessDate)} · ${escapeHtml(access.gym.name)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 40px 18px; background: #f4f6f2; color: #26313a; font-family: Arial, Helvetica, sans-serif; }
  .receipt { max-width: 680px; margin: 0 auto; border-radius: 16px; padding: 34px; background: #fff; box-shadow: 0 14px 40px rgb(30 48 38 / 9%); }
  .brand { display: flex; align-items: baseline; gap: 6px; margin: 0 0 4px; font-size: 26px; font-weight: 800; letter-spacing: -1px; }
  .brand span { color: #84ad3e; }
  .muted { color: #7d8881; font-size: 12px; }
  h1 { margin: 22px 0 4px; font-size: 21px; }
  h2 { margin: 26px 0 10px; color: #3a4640; font-size: 14px; }
  .status { display: inline-block; margin-top: 8px; border-radius: 999px; padding: 5px 10px; background: #eaf6dd; color: #587f2e; font-size: 11px; font-weight: 700; }
  .status.shortage { background: #fff1ea; color: #a65a3c; }
  .status.surplus { background: #eef3ff; color: #5a6d9a; }
  .status.pending { background: #f4f1e4; color: #8a7740; }
  table { width: 100%; margin-top: 10px; border-collapse: collapse; font-size: 13px; }
  th, td { border-bottom: 1px solid #edf0ea; padding: 10px 0; text-align: left; vertical-align: top; }
  th { color: #8b958f; font-size: 10px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; }
  td { color: #3a4640; font-weight: 600; }
  .right { text-align: right; }
  .summary td:first-child { width: 58%; color: #7d8881; font-weight: 500; }
  .total { display: flex; align-items: baseline; justify-content: space-between; margin-top: 24px; border-radius: 12px; padding: 16px 18px; background: #f4f9ec; }
  .total span { color: #6f7d6e; font-size: 11px; text-transform: uppercase; letter-spacing: .6px; }
  .total strong { color: #2d3a2b; font-size: 24px; }
  .toolbar { display: flex; justify-content: flex-end; gap: 8px; margin: 0 auto 14px; max-width: 680px; }
  .toolbar button { border: 0; border-radius: 8px; padding: 9px 16px; background: #29383a; color: #fff; font-size: 12px; font-weight: 600; cursor: pointer; }
  footer { margin-top: 28px; color: #9aa39d; font-size: 10px; line-height: 1.6; }
  @media print { body { padding: 0; background: #fff; } .receipt { box-shadow: none; } .toolbar { display: none; } }
</style>
</head>
<body>
  <div class="toolbar"><button onclick="window.print()">Imprimir cierre</button></div>
  <main class="receipt">
    <p class="brand">pulso<span>.</span></p>
    <p class="muted">Gestión inteligente para gimnasios</p>
    <h1>Cierre de caja</h1>
    <span class="status ${differenceState}">${escapeHtml(differenceLabel)}</span>

    <table class="summary">
      <tr><td>Gimnasio</td><td>${escapeHtml(access.gym.name)}</td></tr>
      <tr><td>Fecha de operación</td><td>${escapeHtml(formatDay(session.businessDate, timeZone))}</td></tr>
      <tr><td>Turno</td><td>${session.shiftNumber}</td></tr>
      <tr><td>Apertura</td><td>${escapeHtml(formatDateTime(session.openedAt, timeZone))}</td></tr>
      <tr><td>Cierre</td><td>${escapeHtml(formatDateTime(session.closedAt, timeZone))}</td></tr>
      <tr><td>Fondo inicial</td><td>${escapeHtml(formatMoney(session.openingFloat, currency))}</td></tr>
      <tr><td>Cobros en efectivo</td><td>${escapeHtml(formatMoney(cashCollected, currency))}</td></tr>
      <tr><td>· Membresías y planes</td><td>${escapeHtml(formatMoney(roundMoney(cashCollected - retailCash), currency))}</td></tr>
      <tr><td>· Ventas de productos</td><td>${escapeHtml(formatMoney(retailCash, currency))}</td></tr>
      <tr><td>Egresos de caja</td><td>− ${escapeHtml(formatMoney(expensesTotal, currency))}</td></tr>
      <tr><td>Efectivo esperado</td><td>${escapeHtml(formatMoney(expected, currency))}</td></tr>
      <tr><td>Monto contado</td><td>${counted === null ? '—' : escapeHtml(formatMoney(counted, currency))}</td></tr>
      <tr><td>Diferencia</td><td>${difference === null ? '—' : escapeHtml(formatMoney(difference, currency))}</td></tr>
    </table>

    <h2>Cobros del día por método</h2>
    <table>
      <thead><tr><th>Método</th><th class="right">Cobrado</th></tr></thead>
      <tbody>${methodRows}</tbody>
    </table>

    <h2>Ventas de productos</h2>
    ${daySales.length
      ? `<p class="muted">${daySales.length} ${daySales.length === 1 ? 'venta registrada' : 'ventas registradas'} · Total ${escapeHtml(formatMoney(retailTotal, currency))} · En efectivo ${escapeHtml(formatMoney(retailCash, currency))}</p>`
      : '<p class="muted">No se registraron ventas de productos en este turno.</p>'}

    <h2>Egresos y retiros</h2>
    ${expenseRows}

    ${session.notes ? `<h2>Notas</h2><p class="muted">${escapeHtml(session.notes)}</p>` : ''}

    <div class="total"><span>Total cobrado del día</span><strong>${escapeHtml(formatMoney(collectedTotal, currency))}</strong></div>

    <footer>
      Este comprobante se genera desde Pulso para respaldar el arqueo de caja del gimnasio.
      No reemplaza a una factura electrónica tributaria.
    </footer>
  </main>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
