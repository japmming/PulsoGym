/**
 * Migración aditiva de cobranza.
 *
 * Agrega abonos parciales, anulación con motivo e historial de abonos. Es
 * idempotente: se puede ejecutar varias veces sin efectos secundarios.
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
  `alter table "payments" add column if not exists "amountPaid" numeric(12,2) not null default 0`,
  `alter table "payments" add column if not exists "voidedAt" timestamptz`,
  `alter table "payments" add column if not exists "voidReason" text`,
  `alter table "payments" add column if not exists "updatedAt" timestamptz not null default now()`,
  `create index if not exists "payments_gym_status_idx" on "payments" ("gymId", "status")`,
  `create table if not exists "payment_allocations" (
    "id" text primary key,
    "gymId" text not null,
    "paymentId" text not null,
    "amount" numeric(12,2) not null,
    "method" text not null,
    "note" text,
    "createdByUserId" text not null,
    "createdAt" timestamptz not null default now()
  )`,
  `create index if not exists "payment_allocations_gym_payment_idx" on "payment_allocations" ("gymId", "paymentId")`,
  `create index if not exists "payment_allocations_gym_created_idx" on "payment_allocations" ("gymId", "createdAt")`,
  // Los pagos históricos ya cobrados arrancan con su importe completo; los
  // pendientes quedan en cero hasta que recepción registre un abono.
  `update "payments" set "amountPaid" = "amount"
     where "status" in ('paid', 'refunded') and "amountPaid" = 0`,
  // La anulación conserva la fila con estado voided; la restricción original
  // no lo contemplaba y hacía fallar la operación.
  `alter table "payments" drop constraint if exists "payments_status_check"`,
  `alter table "payments" add constraint "payments_status_check"
     check ("status" in ('paid', 'pending', 'overdue', 'refunded', 'voided'))`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  const { rows } = await pool.query(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = 'payments'
       and column_name in ('amountPaid', 'voidedAt', 'voidReason', 'updatedAt')
     order by column_name`,
  )
  console.log(rows.length === 4 ? 'Cobranza con abonos y anulación lista.' : 'No se pudieron verificar todas las columnas.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
