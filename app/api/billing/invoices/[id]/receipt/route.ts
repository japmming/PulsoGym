import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { saasInvoices } from '@/lib/db/schema'
import { getGymAccess } from '@/lib/gym-context'
import { billingInvoiceStatusLabel, formatPlanPrice } from '@/lib/billing'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character)
}

function formatDateTime(value: Date | null) {
  if (!value) return 'Sin registrar'
  return new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'America/Lima',
  }).format(value)
}

function formatDay(value: string) {
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00Z`))
}

function methodLabel(value: string | null) {
  if (!value) return 'No registrado'
  const labels: Record<string, string> = {
    card: 'Tarjeta',
    credit_card: 'Tarjeta de crédito',
    debit_card: 'Tarjeta de débito',
    account_money: 'Saldo en Mercado Pago',
    yape: 'Yape',
    bank_transfer: 'Transferencia bancaria',
    cash: 'Efectivo',
  }
  return labels[value] ?? value
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const access = await getGymAccess()
  if (!access) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (access.role !== 'gym_admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  const { id } = await params
  if (!/^[\da-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const [invoice] = await db.select().from(saasInvoices)
    .where(and(eq(saasInvoices.id, id), eq(saasInvoices.gymId, access.gymId)))
    .limit(1)

  if (!invoice || (invoice.status !== 'paid' && invoice.status !== 'refunded')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const amount = formatPlanPrice(Number(invoice.amount), invoice.currency.trim())
  const status = billingInvoiceStatusLabel(invoice.status)
  const provider = invoice.provider === 'mercadopago'
    ? 'Mercado Pago'
    : invoice.provider === 'culqi'
      ? 'Culqi'
      : invoice.provider ?? 'Pago manual'
  const filename = `comprobante-${invoice.reference.replace(/[^A-Za-z0-9-]/g, '')}.html`

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Comprobante ${escapeHtml(invoice.reference)} · ${escapeHtml(access.gym.name)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 40px 18px; background: #f4f6f2; color: #26313a; font-family: Arial, Helvetica, sans-serif; }
  .receipt { max-width: 640px; margin: 0 auto; border-radius: 16px; padding: 34px; background: #fff; box-shadow: 0 14px 40px rgb(30 48 38 / 9%); }
  .brand { display: flex; align-items: baseline; gap: 6px; margin: 0 0 4px; font-size: 26px; font-weight: 800; letter-spacing: -1px; }
  .brand span { color: #84ad3e; }
  .muted { color: #7d8881; font-size: 12px; }
  h1 { margin: 22px 0 4px; font-size: 21px; }
  .status { display: inline-block; margin-top: 8px; border-radius: 999px; padding: 5px 10px; background: #eaf6dd; color: #587f2e; font-size: 11px; font-weight: 700; }
  .status.refunded { background: #f3eefc; color: #6d5a9a; }
  table { width: 100%; margin-top: 24px; border-collapse: collapse; font-size: 13px; }
  th, td { border-bottom: 1px solid #edf0ea; padding: 11px 0; text-align: left; vertical-align: top; }
  th { width: 40%; color: #8b958f; font-size: 10px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; }
  td { color: #3a4640; font-weight: 600; }
  .total { display: flex; align-items: baseline; justify-content: space-between; margin-top: 24px; border-radius: 12px; padding: 16px 18px; background: #f4f9ec; }
  .total span { color: #6f7d6e; font-size: 11px; text-transform: uppercase; letter-spacing: .6px; }
  .total strong { color: #2d3a2b; font-size: 24px; }
  footer { margin-top: 28px; color: #9aa39d; font-size: 10px; line-height: 1.6; }
  @media print { body { padding: 0; background: #fff; } .receipt { box-shadow: none; } }
</style>
</head>
<body>
  <main class="receipt">
    <p class="brand">pulso<span>.</span></p>
    <p class="muted">Gestión inteligente para gimnasios</p>
    <h1>Comprobante de suscripción</h1>
    <span class="status ${invoice.status === 'refunded' ? 'refunded' : ''}">${escapeHtml(status)}</span>

    <table>
      <tr><th>Gimnasio</th><td>${escapeHtml(access.gym.name)}</td></tr>
      <tr><th>Referencia</th><td>${escapeHtml(invoice.reference)}</td></tr>
      <tr><th>Plan</th><td>${escapeHtml(invoice.planName)}</td></tr>
      <tr><th>Período</th><td>${escapeHtml(formatDay(invoice.periodStart))} — ${escapeHtml(formatDay(invoice.periodEnd))}</td></tr>
      <tr><th>Método de pago</th><td>${escapeHtml(provider)} · ${escapeHtml(methodLabel(invoice.paymentMethod))}</td></tr>
      <tr><th>Fecha de pago</th><td>${escapeHtml(formatDateTime(invoice.paidAt))}</td></tr>
    </table>

    <div class="total"><span>Total ${invoice.status === 'refunded' ? 'reembolsado' : 'pagado'}</span><strong>${escapeHtml(amount)}</strong></div>

    <footer>
      Este comprobante se genera desde Pulso y respalda el pago de la suscripción del software.
      No reemplaza a una factura electrónica tributaria. Para consultas, contacta al soporte de Pulso.
    </footer>
  </main>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
