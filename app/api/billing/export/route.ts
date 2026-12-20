import { NextResponse } from 'next/server'
import { asc, desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { gymMembers, payments, saasInvoices } from '@/lib/db/schema'
import { getGymAccess } from '@/lib/gym-context'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type ExportKind = 'socios' | 'pagos' | 'facturas'

function csvCell(value: unknown) {
  let text = value == null ? '' : String(value)
  // Evita que un nombre u otro dato libre se ejecute como fórmula al abrir
  // el CSV en Excel, Sheets u otro programa de hojas de cálculo.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

function toCsv(headers: string[], rows: unknown[][]) {
  return `\uFEFF${[headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

function iso(value: Date | null) {
  return value ? value.toISOString() : ''
}

/**
 * Exportación de datos del gimnasio como red de seguridad. El dueño puede
 * descargar socios, pagos y facturas incluso si la suscripción está restringida.
 */
export async function GET(request: Request) {
  const access = await getGymAccess()
  if (!access) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (access.role !== 'gym_admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  const kindParam = new URL(request.url).searchParams.get('type') ?? 'socios'
  if (kindParam !== 'socios' && kindParam !== 'pagos' && kindParam !== 'facturas') {
    return NextResponse.json({ error: 'invalid_type' }, { status: 400 })
  }
  const kind: ExportKind = kindParam

  let csv = ''
  if (kind === 'socios') {
    const rows = await db.select({
      name: gymMembers.name,
      documentNumber: gymMembers.documentNumber,
      phone: gymMembers.phone,
      email: gymMembers.email,
      birthDate: gymMembers.birthDate,
      status: gymMembers.status,
      createdAt: gymMembers.createdAt,
    }).from(gymMembers)
      .where(eq(gymMembers.gymId, access.gymId))
      .orderBy(asc(gymMembers.name))
      .limit(10_000)
    csv = toCsv(
      ['Nombre', 'Documento', 'Teléfono', 'Correo', 'Fecha de nacimiento', 'Estado', 'Alta'],
      rows.map(row => [
        row.name,
        row.documentNumber,
        row.phone,
        row.email,
        row.birthDate,
        row.status === 'active' ? 'Activo' : 'Inactivo',
        iso(row.createdAt),
      ]),
    )
  } else if (kind === 'pagos') {
    const rows = await db.select({
      memberName: payments.memberName,
      description: payments.description,
      amount: payments.amount,
      amountPaid: payments.amountPaid,
      currency: payments.currency,
      method: payments.method,
      status: payments.status,
      dueDate: payments.dueDate,
      paidAt: payments.paidAt,
      reference: payments.reference,
      voidedAt: payments.voidedAt,
      voidReason: payments.voidReason,
      createdAt: payments.createdAt,
    }).from(payments)
      .where(eq(payments.gymId, access.gymId))
      .orderBy(desc(payments.createdAt))
      .limit(10_000)
    csv = toCsv(
      ['Socio', 'Concepto', 'Monto', 'Abonado', 'Saldo', 'Moneda', 'Método', 'Estado', 'Vencimiento', 'Pagado el', 'Anulado el', 'Motivo de anulación', 'Referencia', 'Registrado el'],
      rows.map(row => [
        row.memberName,
        row.description,
        row.amount,
        row.amountPaid,
        Math.max(0, Math.round((Number(row.amount) - Number(row.amountPaid)) * 100) / 100),
        row.currency.trim(),
        row.method,
        row.status,
        row.dueDate,
        iso(row.paidAt),
        iso(row.voidedAt),
        row.voidReason,
        row.reference,
        iso(row.createdAt),
      ]),
    )
  } else {
    const rows = await db.select({
      reference: saasInvoices.reference,
      planName: saasInvoices.planName,
      amount: saasInvoices.amount,
      currency: saasInvoices.currency,
      status: saasInvoices.status,
      periodStart: saasInvoices.periodStart,
      periodEnd: saasInvoices.periodEnd,
      dueDate: saasInvoices.dueDate,
      paidAt: saasInvoices.paidAt,
      provider: saasInvoices.provider,
      paymentMethod: saasInvoices.paymentMethod,
      createdAt: saasInvoices.createdAt,
    }).from(saasInvoices)
      .where(eq(saasInvoices.gymId, access.gymId))
      .orderBy(desc(saasInvoices.createdAt))
      .limit(10_000)
    csv = toCsv(
      ['Referencia', 'Plan', 'Monto', 'Moneda', 'Estado', 'Inicio', 'Fin', 'Vence', 'Pagada el', 'Pasarela', 'Método', 'Emitida el'],
      rows.map(row => [
        row.reference,
        row.planName,
        row.amount,
        row.currency.trim(),
        row.status,
        row.periodStart,
        row.periodEnd,
        row.dueDate,
        iso(row.paidAt),
        row.provider,
        row.paymentMethod,
        iso(row.createdAt),
      ]),
    )
  }

  const slug = access.gym.slug.replace(/[^a-z0-9-]/gi, '') || 'gimnasio'
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${kind}-${slug}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
