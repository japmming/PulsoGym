import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { sweepBillingSubscriptions } from '@/lib/billing-server'
import { sweepOverduePayments } from '@/lib/payments-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Tarea programada de facturación.
 *
 * Se recomienda ejecutarla una vez al día (por ejemplo, con Vercel Cron). Revisa
 * pruebas y períodos vencidos para emitir la factura pendiente aunque el
 * gimnasio no abra el panel. Los avisos visuales aparecen al iniciar sesión.
 */
async function run(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) {
    return NextResponse.json({ error: 'cron_not_configured' }, { status: 503 })
  }
  const authorization = request.headers.get('authorization') ?? ''
  const provided = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  // Se compara por hash para evitar fugas por longitud y ataques de tiempo.
  const expected = createHash('sha256').update(secret).digest()
  const actual = createHash('sha256').update(provided).digest()
  if (!timingSafeEqual(expected, actual)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  try {
    const [result, overdue] = await Promise.all([
      sweepBillingSubscriptions(),
      sweepOverduePayments(),
    ])
    return NextResponse.json({
      status: 'ok',
      ...result,
      overduePayments: overdue.updated,
      ranAt: new Date().toISOString(),
    })
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'billing.cron_failed',
      message: error instanceof Error ? error.message : String(error),
    }))
    return NextResponse.json({ error: 'cron_failed' }, { status: 500 })
  }
}

export async function GET(request: Request) {
  return run(request)
}

export async function POST(request: Request) {
  return run(request)
}
