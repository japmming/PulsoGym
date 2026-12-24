/**
 * Migración aditiva de turnos de caja, arqueos intermedios y PIN de caja.
 * Idempotente: se puede ejecutar varias veces.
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
  `alter table "cash_sessions" drop constraint if exists "cash_sessions_gym_date_idx"`,
  `drop index if exists "cash_sessions_gym_date_idx"`,
  `alter table "cash_sessions" add column if not exists "shift_number" integer not null default 1`,
  `create unique index if not exists "cash_sessions_gym_date_shift_idx" on "cash_sessions" ("gymId", "businessDate", "shift_number")`,
  `create unique index if not exists "cash_sessions_one_open_per_gym_idx" on "cash_sessions" ("gymId") where "status" = 'open'`,
  `create table if not exists "cash_checks" (
    "id" text primary key,
    "gymId" text not null,
    "sessionId" text not null,
    "expectedCash" numeric(12,2) not null default 0,
    "countedCash" numeric(12,2) not null default 0,
    "difference" numeric(12,2) not null default 0,
    "notes" text,
    "createdByUserId" text not null,
    "createdAt" timestamptz not null default now()
  )`,
  `create index if not exists "cash_checks_gym_session_idx" on "cash_checks" ("gymId", "sessionId", "createdAt")`,
  `alter table "gym_profiles" add column if not exists "cash_pin_hash" text`,
  `alter table "gym_profiles" add column if not exists "cash_pin_enabled" boolean not null default false`,
  `alter table "class_reservations" add column if not exists "credits_charged" boolean not null default false`,
  `create index if not exists "payments_gym_due_date_idx" on "payments" ("gymId", "dueDate")`,
  `create index if not exists "product_sales_gym_voided_created_idx" on "product_sales" ("gymId", "voidedAt", "createdAt")`,
  `create index if not exists "cash_expenses_gym_created_idx" on "cash_expenses" ("gymId", "createdAt")`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  console.log('Turnos, arqueos y PIN de caja listos.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
