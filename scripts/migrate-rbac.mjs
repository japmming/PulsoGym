/**
 * Migración aditiva para la base SaaS de PulsoGym.
 *
 * Agrega la columna `permissions` a `gym_memberships` para que un
 * administrador pueda definir accesos por módulo a su equipo. Es idempotente:
 * se puede ejecutar varias veces sin efectos secundarios.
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
  `alter table "gym_memberships" add column if not exists "permissions" jsonb`,
  `create index if not exists "gym_memberships_gym_active_idx" on "gym_memberships" ("gymId", "isActive")`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement}`)
  }
  const { rows } = await pool.query(
    `select column_name, data_type from information_schema.columns
     where table_name = 'gym_memberships' and column_name = 'permissions'`,
  )
  console.log(rows.length ? 'Columna permissions lista.' : 'No se pudo verificar la columna permissions.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
