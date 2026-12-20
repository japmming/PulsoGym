/**
 * Migración aditiva para la facturación del SaaS.
 *
 * Crea la suscripción del gimnasio y sus facturas. Es idempotente: se puede
 * ejecutar varias veces sin efectos secundarios.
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
  `create table if not exists "saas_subscriptions" (
    "id" text primary key,
    "gymId" text not null unique,
    "planId" text not null,
    "status" text not null default 'trialing',
    "trial_ends_at" timestamptz,
    "current_period_start" timestamptz,
    "current_period_end" timestamptz,
    "created_at" timestamptz not null default now(),
    "updated_at" timestamptz not null default now()
  )`,
  `create index if not exists "saas_subscriptions_status_idx" on "saas_subscriptions" ("status")`,
  `alter table "saas_subscriptions" add column if not exists "auto_renew_enabled" boolean not null default false`,
  `alter table "saas_subscriptions" add column if not exists "provider_customer_id" text`,
  `alter table "saas_subscriptions" add column if not exists "provider_card_id" text`,
  `alter table "saas_subscriptions" add column if not exists "provider_card_brand" text`,
  `alter table "saas_subscriptions" add column if not exists "provider_card_last4" text`,
  `alter table "saas_subscriptions" add column if not exists "provider_plan_id" text`,
  `alter table "saas_subscriptions" add column if not exists "provider_subscription_id" text`,
  `alter table "saas_subscriptions" add column if not exists "provider_subscription_status" text`,
  `alter table "saas_subscriptions" add column if not exists "provider_next_charge_at" timestamptz`,
  `alter table "saas_subscriptions" add column if not exists "provider_canceled_at" timestamptz`,
  `create unique index if not exists "saas_subscriptions_provider_subscription_idx" on "saas_subscriptions" ("provider_subscription_id")`,
  `create table if not exists "saas_invoices" (
    "id" text primary key,
    "gymId" text not null,
    "planId" text not null,
    "plan_name" text not null,
    "amount" numeric(12,2) not null,
    "currency" char(3) not null default 'PEN',
    "status" text not null default 'pending',
    "period_start" date not null,
    "period_end" date not null,
    "due_date" date not null,
    "paid_at" timestamptz,
    "reference" text not null unique,
    "created_at" timestamptz not null default now()
  )`,
  `create index if not exists "saas_invoices_gym_created_idx" on "saas_invoices" ("gymId", "created_at")`,
  `create index if not exists "saas_invoices_gym_status_idx" on "saas_invoices" ("gymId", "status")`,
  `alter table "saas_invoices" add column if not exists "provider" text`,
  `alter table "saas_invoices" add column if not exists "provider_preference_id" text`,
  `alter table "saas_invoices" add column if not exists "provider_payment_id" text`,
  `alter table "saas_invoices" add column if not exists "checkout_url" text`,
  `alter table "saas_invoices" add column if not exists "payment_method" text`,
  `create unique index if not exists "saas_invoices_provider_payment_idx" on "saas_invoices" ("provider_payment_id")`,
  `create table if not exists "saas_payment_events" (
    "id" text primary key,
    "provider" text not null,
    "event_id" text not null unique,
    "event_type" text not null,
    "payload" jsonb not null default '{}',
    "gym_id" text,
    "invoice_id" text,
    "processing_error" text,
    "processed_at" timestamptz,
    "created_at" timestamptz not null default now()
  )`,
  `alter table "saas_payment_events" add column if not exists "provider_payment_id" text`,
  `alter table "saas_payment_events" add column if not exists "outcome" text`,
  `alter table "saas_payment_events" add column if not exists "processing_error" text`,
  `create index if not exists "saas_payment_events_provider_created_idx" on "saas_payment_events" ("provider", "created_at")`,
  `create index if not exists "saas_payment_events_invoice_idx" on "saas_payment_events" ("invoice_id")`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  const { rows } = await pool.query(
    `select table_name from information_schema.tables
     where table_schema = 'public'
       and table_name in ('saas_subscriptions', 'saas_invoices', 'saas_payment_events')
     order by table_name`,
  )
  console.log(rows.length === 3 ? 'Tablas de facturación listas.' : 'No se pudieron verificar las tablas de facturación.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
