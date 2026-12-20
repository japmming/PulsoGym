/**
 * Migración aditiva de inventario y ventas de productos (POS).
 *
 * Crea el catálogo, las ventas y su detalle. Es idempotente y no toca los
 * datos existentes de socios, membresías ni cobranzas.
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
  `create table if not exists "products" (
    "id" text primary key,
    "gymId" text not null,
    "name" text not null,
    "sku" text,
    "category" text not null default 'General',
    "price" numeric(12,2) not null default 0,
    "cost" numeric(12,2) not null default 0,
    "stock" integer not null default 0,
    "minStock" integer not null default 0,
    "isActive" boolean not null default true,
    "createdByUserId" text not null,
    "createdAt" timestamptz not null default now(),
    "updatedAt" timestamptz not null default now()
  )`,
  `create unique index if not exists "products_gym_sku_idx" on "products" ("gymId", "sku")`,
  `create index if not exists "products_gym_active_idx" on "products" ("gymId", "isActive")`,
  `create index if not exists "products_gym_name_idx" on "products" ("gymId", "name")`,
  `create table if not exists "product_sales" (
    "id" text primary key,
    "gymId" text not null,
    "memberId" text,
    "memberName" text,
    "total" numeric(12,2) not null,
    "costTotal" numeric(12,2) not null default 0,
    "method" text not null,
    "createdByUserId" text not null,
    "voidedAt" timestamptz,
    "voidReason" text,
    "createdAt" timestamptz not null default now(),
    "updatedAt" timestamptz not null default now()
  )`,
  `create index if not exists "product_sales_gym_created_idx" on "product_sales" ("gymId", "createdAt")`,
  `create index if not exists "product_sales_gym_method_idx" on "product_sales" ("gymId", "method")`,
  `create table if not exists "product_sale_items" (
    "id" text primary key,
    "gymId" text not null,
    "saleId" text not null,
    "productId" text,
    "name" text not null,
    "quantity" integer not null,
    "unitPrice" numeric(12,2) not null,
    "unitCost" numeric(12,2) not null default 0,
    "lineTotal" numeric(12,2) not null,
    "createdAt" timestamptz not null default now()
  )`,
  `create index if not exists "product_sale_items_gym_sale_idx" on "product_sale_items" ("gymId", "saleId")`,
  `create index if not exists "product_sale_items_gym_product_idx" on "product_sale_items" ("gymId", "productId")`,
]

try {
  for (const statement of statements) {
    await pool.query(statement)
    console.log(`OK: ${statement.split('\n')[0]}…`)
  }
  const { rows } = await pool.query(
    `select table_name from information_schema.tables
     where table_schema = 'public'
       and table_name in ('products', 'product_sales', 'product_sale_items')
     order by table_name`,
  )
  console.log(rows.length === 3 ? 'Inventario y ventas listos.' : 'No se pudieron verificar todas las tablas.')
} catch (error) {
  console.error('La migración falló:', error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await pool.end()
}
