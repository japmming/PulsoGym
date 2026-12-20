/**
 * Migración aditiva de caja diaria y reportes de cobranza.
 *
 * Crea el cierre de caja, los egresos manuales y completa los abonos de los
 * pagos históricos ya cobrados, para que los reportes usen
 * `payment_allocations` como fuente real del dinero recibido.
 *
 * Es idempotente: se puede ejecutar varias veces sin efectos secundarios.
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
  `create table if not exists "cash_sessions" (
    "id" text primary key,
    "gymId" text not null,
    "businessDate" date not null,
    "status" text not null default 'open',
    "openingFloat" numeric(12,2) not null default 0,
    "expectedCash" numeric(12,2) not null default 0,
    "countedCash" numeric(12,2),
    "difference" numeric(12,2),
    "notes" text,
    "openedByUserId" text not null,
    "closedByUserId" text,
    "openedAt" timestamptz not null default now(),
    "closedAt" timestamptz,
    "createdAt" timestamptz not null default now(),
    "updatedAt" timestamptz not null default now()
  )`,
  `create unique index if not exists "cash_sessions_gym_date_idx" on "cash_sessions" ("gymId", "businessDate")`,
  `create index if not exists "cash_sessions_gym_status_idx" on "cash_sessions" ("gymId", "status")`,
  `create table if not exists "cash_expenses" (
    "id" text primary key,
    "gymId" text not null,
    "sessionId" text not null,
    "description" text not null,
    "amount" numeric(12,2) not null,
    "createdByUserId" text not null,
    "createdAt" timestamptz not null default now()
  )`,
  `create index if not exists "cash_expenses_gym_session_idx" on "cash_expenses" ("gymId", "sessionId")`,
  // Los pagos históricos cobrados antes de existir los abonos necesitan una
  // asignación para aparecer como ingreso real en caja y reportes.
  `insert into "payment_allocations" ("id", "gymId", "paymentId", "amount", "method", "note", "createdByUserId", "createdAt")
   select gen_random_uuid()::text, p."gymId", p."id", p."amountPaid", p."method", 'Saldo histórico', p."userId", coalesce(p."paidAt", p."createdAt")
   from "payments" p
   where p."amountPaid" > 0
     and not exists (
       select 1 from "payment_allocations" a where a."paymentId" = p."id"
     )`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  const { rows } = await pool.query(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_name in ('cash_sessions', 'cash_expenses')
     order by table_name`,
  )
  console.log(rows.length === 2 ? 'Caja diaria y reportes listos.' : 'No se pudieron verificar todas las tablas.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
