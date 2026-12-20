/**
 * Migración aditiva del ciclo de membresías.
 *
 * Agrega el congelamiento, la cancelación con motivo y la fecha de
 * actualización. Es idempotente: se puede ejecutar varias veces.
 *
 * Uso: npm run db:migrate
 */
import { readFileSync } from 'node:fs'
import pg from 'pg'

function loadEnv() {
  try {
    const raw = readFileSync('.env.local', 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue
      const index = trimmed.indexOf('=')
      const key = trimmed.slice(0, index).trim()
      const value = trimmed.slice(index + 1).trim().replace(/^"|"$/g, '')
      if (!process.env[key]) process.env[key] = value
    }
  } catch {
    // En producción las variables llegan por el entorno del hosting.
  }
}

loadEnv()

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL. Configúrala en .env.local o en el entorno.')
  process.exit(1)
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: true },
})

const statements = [
  `alter table "membership_plans" add column if not exists "updatedAt" timestamptz not null default now()`,
  `alter table "member_memberships" add column if not exists "paused_on" date`,
  `alter table "member_memberships" add column if not exists "paused_until" date`,
  `alter table "member_memberships" add column if not exists "canceledAt" timestamptz`,
  `alter table "member_memberships" add column if not exists "cancel_reason" text`,
  `alter table "member_memberships" add column if not exists "updatedAt" timestamptz not null default now()`,
  `create index if not exists "member_memberships_gym_status_idx" on "member_memberships" ("gymId", "status")`,
  // El ciclo 2.0 usa paused/cancelled además de los estados históricos.
  `alter table "member_memberships" drop constraint if exists "member_memberships_status_check"`,
  `alter table "member_memberships" add constraint "member_memberships_status_check"
     check ("status" in ('active', 'paused', 'cancelled', 'frozen', 'expired'))`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  const { rows } = await pool.query(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = 'member_memberships'
       and column_name in ('paused_on', 'paused_until', 'canceledAt', 'cancel_reason', 'updatedAt')
     order by column_name`,
  )
  console.log(rows.length === 5 ? 'Ciclo de membresías listo.' : 'No se pudieron verificar todas las columnas.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
