/**
 * Migración aditiva para el portal del socio.
 *
 * Crea las tablas de códigos de activación y vínculos entre una cuenta
 * Better Auth y el perfil de socio del gimnasio, y agrega `member_id` a las
 * reservas de clases para identificar al socio que reserva desde el portal.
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
  `create table if not exists "member_portal_codes" (
    "id" text primary key,
    "gymId" text not null,
    "memberId" text not null,
    "createdByUserId" text not null,
    "code_hash" text not null,
    "expires_at" timestamptz not null,
    "used_at" timestamptz,
    "used_by_user_id" text,
    "revoked_at" timestamptz,
    "created_at" timestamptz not null default now()
  )`,
  `create unique index if not exists "member_portal_codes_hash_idx" on "member_portal_codes" ("code_hash")`,
  `create index if not exists "member_portal_codes_gym_member_idx" on "member_portal_codes" ("gymId", "memberId")`,
  `create index if not exists "member_portal_codes_expires_idx" on "member_portal_codes" ("expires_at")`,
  `create table if not exists "member_portal_links" (
    "id" text primary key,
    "gymId" text not null,
    "memberId" text not null,
    "userId" text not null,
    "revoked_at" timestamptz,
    "last_seen_at" timestamptz,
    "created_at" timestamptz not null default now()
  )`,
  `create unique index if not exists "member_portal_links_member_idx" on "member_portal_links" ("memberId")`,
  `create unique index if not exists "member_portal_links_user_gym_idx" on "member_portal_links" ("gymId", "userId")`,
  `create index if not exists "member_portal_links_user_idx" on "member_portal_links" ("userId")`,
  `alter table "class_reservations" add column if not exists "member_id" text`,
  // Algunas bases de prueba llegaron a usar memberId; el esquema de Drizzle y
  // el resto de las migraciones esperan member_id, así que conservamos el dato.
  `do $$
   begin
     if exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'class_reservations' and column_name = 'memberId'
     ) then
       update "class_reservations" set member_id = "memberId" where member_id is null and "memberId" is not null;
       alter table "class_reservations" drop column "memberId";
     end if;
   end $$`,
  `create index if not exists "class_reservations_gym_member_idx" on "class_reservations" ("gymId", member_id)`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  const { rows } = await pool.query(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_name in ('member_portal_codes', 'member_portal_links')
     order by table_name`,
  )
  console.log(rows.length === 2 ? 'Tablas del portal listas.' : 'No se pudieron verificar las tablas del portal.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
