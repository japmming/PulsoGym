/**
 * Migración aditiva de créditos de clase por membresía.
 *
 * `membership_plans.class_credits` define cuántos créditos otorga cada ciclo;
 * `member_memberships.credits_used` lleva el consumo de ese ciclo. Idempotente.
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
  `alter table "member_memberships" add column if not exists "credits_used" integer not null default 0`,
  `do $$
  begin
    if not exists (
      select 1 from pg_constraint where conname = 'member_memberships_credits_used_check'
    ) then
      alter table "member_memberships"
        add constraint "member_memberships_credits_used_check" check ("credits_used" >= 0);
    end if;
  end $$`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  console.log('Créditos de clase listos.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
