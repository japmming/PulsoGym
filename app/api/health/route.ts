import { NextResponse } from 'next/server'
import { pool } from '@/lib/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await pool.query('SELECT 1')
    return NextResponse.json({ status: 'ok' }, { status: 200 })
  } catch {
    console.error(JSON.stringify({ level: 'error', event: 'health.database_unavailable' }))
    return NextResponse.json({ status: 'unavailable' }, { status: 503 })
  }
}
