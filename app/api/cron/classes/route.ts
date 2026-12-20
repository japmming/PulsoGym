import { NextResponse } from 'next/server'
import { expireClassWaitlist } from '@/lib/classes-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Ejecuta el cierre automático de listas de espera.
 * Programarlo 15 minutos antes de cada hora con Authorization: Bearer <CRON_SECRET>.
 */
async function run(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return NextResponse.json({ error: 'cron_not_configured' }, { status: 503 })
  const authorization = request.headers.get('authorization') ?? ''
  const provided = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (provided !== secret) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  try {
    const result = await expireClassWaitlist()
    return NextResponse.json({ status: 'ok', ...result, ranAt: new Date().toISOString() })
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'classes.cron_failed',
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
