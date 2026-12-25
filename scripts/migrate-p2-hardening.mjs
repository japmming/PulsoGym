/**
 * Migración aditiva de endurecimiento P2:
 * - tabla `rateLimit` para el rate limiting persistente de Better Auth y acciones sensibles
 * - una sola factura pending por gimnasio
 * - índices compuestos para consultas diarias de check-ins y listas de espera
 *
 * Idempotente: se puede ejecutar varias veces.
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
  `create table if not exists "rateLimit" (
    "id" text primary key default gen_random_uuid(),
    "key" text not null unique,
    "count" integer not null,
    "lastRequest" bigint not null
  )`,
  // Compatibilidad con instalaciones donde la tabla se creó sin `id`: Better Auth
  // valida que toda tabla tenga columna `id` y que `key` sea única.
  `alter table "rateLimit" add column if not exists "id" text`,
  `update "rateLimit" set "id" = md5("key") where "id" is null`,
  `alter table "rateLimit" alter column "id" set not null`,
  `alter table "rateLimit" alter column "id" set default gen_random_uuid()`,
  `alter table "rateLimit" drop constraint if exists "rateLimit_pkey"`,
  `alter table "rateLimit" add primary key ("id")`,
  `create unique index if not exists "rateLimit_key_idx" on "rateLimit" ("key")`,
  `create unique index if not exists "saas_invoices_one_pending_per_gym_idx" on "saas_invoices" ("gymId") where "status" = 'pending'`,
  `create index if not exists "checkin_records_gym_local_date_idx" on "checkin_records" ("gymId", "localDate")`,
  `create index if not exists "class_reservations_status_session_idx" on "class_reservations" (status, "sessionId")`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  console.log('Endurecimiento P2 listo.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
