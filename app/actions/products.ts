'use server'

import { and, desc, eq, gte, ilike, inArray, or } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { requireGymContext } from '@/lib/gym-context'
import { gymAuditLogs, gymMembers, gymProfiles, productSaleItems, productSales, products } from '@/lib/db/schema'
import type { PaymentMethod } from '@/lib/payment-types'
import { roundMoney } from '@/lib/cash-cycle'
import {
  inventoryValue,
  lineTotal,
  parseQuantity,
  remainingStock,
  saleTotals,
  stockState,
} from '@/lib/retail-cycle'
import { dateInTimezone, offsetIsoDate } from '@/lib/dashboard-analytics'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery, type TableResult } from '@/lib/pagination'

const METHODS: PaymentMethod[] = ['cash', 'yape', 'transfer', 'card']
const MAX_AMOUNT = 1_000_000
const MAX_STOCK = 100_000
const ID_PATTERN = /^[\da-f-]{36}$/i

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export type ProductRecord = {
  id: string
  name: string
  sku: string | null
  category: string
  price: number
  cost: number
  stock: number
  minStock: number
  isActive: boolean
  createdAt: string
}

export type SaleItemRecord = {
  id: string
  productId: string | null
  name: string
  quantity: number
  unitPrice: number
  unitCost: number
  lineTotal: number
}

export type ProductSaleRecord = {
  id: string
  memberId: string | null
  memberName: string | null
  total: number
  costTotal: number
  profit: number
  method: PaymentMethod
  voidedAt: string | null
  voidReason: string | null
  createdAt: string
  items: SaleItemRecord[]
}

export type MethodSaleTotal = {
  method: PaymentMethod
  amount: number
  count: number
}

export type RetailOverview = {
  today: string
  currency: string
  products: ProductRecord[]
  lowStock: ProductRecord[]
  todayTotals: {
    salesTotal: number
    costTotal: number
    profit: number
    salesCount: number
    units: number
    cashTotal: number
  }
  inventory: {
    value: number
    units: number
    activeCount: number
    lowStockCount: number
    outOfStockCount: number
  }
  topProducts: { name: string; quantity: number; amount: number }[]
  recentSales: ProductSaleRecord[]
}

export type RetailReport = {
  days: number
  from: string
  to: string
  total: number
  costTotal: number
  profit: number
  count: number
  units: number
  byMethod: MethodSaleTotal[]
  byProduct: { name: string; quantity: number; amount: number }[]
  daily: { date: string; total: number; count: number }[]
}

function revalidateRetailViews() {
  revalidatePath('/inventario')
  revalidatePath('/finanzas')
  revalidatePath('/resumen')
}

function parseMoney(value: unknown, allowZero = true): number | null {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return null
  if (allowZero ? numeric < 0 : numeric <= 0) return null
  if (numeric > MAX_AMOUNT) return null
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(numeric))) return null
  return roundMoney(numeric)
}

function parseStock(value: unknown, max = MAX_STOCK): number | null {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric) || !Number.isInteger(numeric) || numeric < 0 || numeric > max) return null
  return numeric
}

function cleanText(value: unknown, max: number, fallback = ''): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback
}

function isMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && (METHODS as string[]).includes(value)
}

function methodTotals(bucket: Map<PaymentMethod, { amount: number; count: number }>): MethodSaleTotal[] {
  return METHODS.map(method => {
    const entry = bucket.get(method)
    return { method, amount: roundMoney(entry?.amount ?? 0), count: entry?.count ?? 0 }
  })
}

function toProductRecord(row: typeof products.$inferSelect): ProductRecord {
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    category: row.category,
    price: row.price,
    cost: row.cost,
    stock: row.stock,
    minStock: row.minStock,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  }
}

function toSaleRecord(
  row: typeof productSales.$inferSelect,
  items: SaleItemRecord[],
): ProductSaleRecord {
  return {
    id: row.id,
    memberId: row.memberId,
    memberName: row.memberName,
    total: row.total,
    costTotal: row.costTotal,
    profit: roundMoney(row.total - row.costTotal),
    method: isMethod(row.method) ? row.method : 'cash',
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason,
    createdAt: row.createdAt.toISOString(),
    items,
  }
}

async function findDuplicateSku(tx: Tx, gymId: string, sku: string | null, excludeId?: string) {
  if (!sku) return false
  const [row] = await tx.select({ id: products.id }).from(products)
    .where(and(eq(products.gymId, gymId), eq(products.sku, sku)))
    .limit(1)
  return Boolean(row && row.id !== excludeId)
}

function escapeLike(value: string) {
  return value.replace(/[%_\\]/g, '\\$&')
}

/** Catálogo, alertas de stock y ventas recientes del punto de venta. */
export async function getRetailData(): Promise<RetailOverview> {
  const access = await requireGymContext('products.view')
  const { gymId } = access
  const timeZone = access.gym.timezone
  const today = dateInTimezone(new Date(), timeZone)
  const historyFrom = offsetIsoDate(today, -220)
  const fromDate = new Date(`${historyFrom}T00:00:00Z`)

  const [productRows, saleRows] = await Promise.all([
    db.select().from(products)
      .where(eq(products.gymId, gymId))
      .orderBy(desc(products.isActive), products.name)
      .limit(500),
    db.select().from(productSales)
      .where(and(eq(productSales.gymId, gymId), gte(productSales.createdAt, fromDate)))
      .orderBy(desc(productSales.createdAt))
      .limit(4000),
  ])

  const saleIds = saleRows.map(sale => sale.id)
  const itemRows = saleIds.length
    ? await db.select().from(productSaleItems)
        .where(and(eq(productSaleItems.gymId, gymId), inArray(productSaleItems.saleId, saleIds)))
        .orderBy(productSaleItems.createdAt)
    : []

  const itemsBySale = new Map<string, SaleItemRecord[]>()
  for (const item of itemRows) {
    const entry = itemsBySale.get(item.saleId) ?? []
    entry.push({
      id: item.id,
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      unitCost: item.unitCost,
      lineTotal: item.lineTotal,
    })
    itemsBySale.set(item.saleId, entry)
  }

  const activeSales = saleRows.filter(sale => !sale.voidedAt)
  const todaySales = activeSales.filter(sale => dateInTimezone(sale.createdAt, timeZone) === today)
  const last30 = activeSales.filter(sale => {
    const day = dateInTimezone(sale.createdAt, timeZone)
    return day >= offsetIsoDate(today, -29) && day <= today
  })

  const todayTotals = {
    salesTotal: roundMoney(todaySales.reduce((total, sale) => total + sale.total, 0)),
    costTotal: roundMoney(todaySales.reduce((total, sale) => total + sale.costTotal, 0)),
    salesCount: todaySales.length,
    cashTotal: roundMoney(todaySales.filter(sale => sale.method === 'cash').reduce((total, sale) => total + sale.total, 0)),
    units: todaySales.reduce((total, sale) => total + (itemsBySale.get(sale.id) ?? []).reduce((sum, item) => sum + item.quantity, 0), 0),
    profit: 0,
  }
  todayTotals.profit = roundMoney(todayTotals.salesTotal - todayTotals.costTotal)
  const topBucket = new Map<string, { name: string; quantity: number; amount: number }>()
  for (const sale of last30) {
    for (const item of itemsBySale.get(sale.id) ?? []) {
      const entry = topBucket.get(item.name) ?? { name: item.name, quantity: 0, amount: 0 }
      entry.quantity += item.quantity
      entry.amount = roundMoney(entry.amount + item.lineTotal)
      topBucket.set(item.name, entry)
    }
  }

  const activeProducts = productRows.filter(product => product.isActive)
  const lowStock = activeProducts.filter(product => stockState(product.stock, product.minStock) !== 'ok')

  return {
    today,
    currency: access.gym.currency,
    products: productRows.map(toProductRecord),
    lowStock: lowStock.map(toProductRecord),
    todayTotals,
    inventory: {
      value: inventoryValue(productRows),
      units: productRows.reduce((total, product) => total + product.stock, 0),
      activeCount: activeProducts.length,
      lowStockCount: activeProducts.filter(product => stockState(product.stock, product.minStock) === 'low').length,
      outOfStockCount: activeProducts.filter(product => stockState(product.stock, product.minStock) === 'out').length,
    },
    topProducts: [...topBucket.values()].sort((a, b) => b.amount - a.amount).slice(0, 6),
    recentSales: saleRows.slice(0, 40).map(sale => toSaleRecord(sale, itemsBySale.get(sale.id) ?? [])),
  }
}

/** Reporte de ventas de tienda para 7, 30 o 90 días. */
export async function getRetailReport(days = 30): Promise<RetailReport> {
  const access = await requireGymContext('products.view')
  const { gymId } = access
  const timeZone = access.gym.timezone
  const today = dateInTimezone(new Date(), timeZone)
  const safeDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30
  const from = offsetIsoDate(today, -(safeDays - 1))
  const queryFrom = new Date(`${offsetIsoDate(from, -2)}T00:00:00Z`)

  const saleRows = await db.select().from(productSales)
    .where(and(eq(productSales.gymId, gymId), gte(productSales.createdAt, queryFrom)))
    .orderBy(desc(productSales.createdAt))
    .limit(4000)
  const saleIds = saleRows.map(sale => sale.id)
  const itemRows = saleIds.length
    ? await db.select().from(productSaleItems)
        .where(and(eq(productSaleItems.gymId, gymId), inArray(productSaleItems.saleId, saleIds)))
    : []

  const itemsBySale = new Map<string, SaleItemRecord[]>()
  for (const item of itemRows) {
    const entry = itemsBySale.get(item.saleId) ?? []
    entry.push({
      id: item.id,
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      unitCost: item.unitCost,
      lineTotal: item.lineTotal,
    })
    itemsBySale.set(item.saleId, entry)
  }

  const methodBucket = new Map<PaymentMethod, { amount: number; count: number }>()
  const productBucket = new Map<string, { name: string; quantity: number; amount: number }>()
  const dailyBucket = new Map<string, { total: number; count: number }>()
  let total = 0
  let costTotal = 0
  let count = 0
  let units = 0

  for (const sale of saleRows) {
    if (sale.voidedAt) continue
    const day = dateInTimezone(sale.createdAt, timeZone)
    if (day < from || day > today) continue
    const method: PaymentMethod = isMethod(sale.method) ? sale.method : 'cash'
    const entry = methodBucket.get(method) ?? { amount: 0, count: 0 }
    methodBucket.set(method, { amount: roundMoney(entry.amount + sale.total), count: entry.count + 1 })
    total = roundMoney(total + sale.total)
    costTotal = roundMoney(costTotal + sale.costTotal)
    count += 1
    const daily = dailyBucket.get(day) ?? { total: 0, count: 0 }
    dailyBucket.set(day, { total: roundMoney(daily.total + sale.total), count: daily.count + 1 })
    for (const item of itemsBySale.get(sale.id) ?? []) {
      units += item.quantity
      const productEntry = productBucket.get(item.name) ?? { name: item.name, quantity: 0, amount: 0 }
      productEntry.quantity += item.quantity
      productEntry.amount = roundMoney(productEntry.amount + item.lineTotal)
      productBucket.set(item.name, productEntry)
    }
  }

  const daily = Array.from({ length: safeDays }, (_, index) => {
    const date = offsetIsoDate(from, index)
    const entry = dailyBucket.get(date)
    return { date, total: entry?.total ?? 0, count: entry?.count ?? 0 }
  })

  return {
    days: safeDays,
    from,
    to: today,
    total,
    costTotal,
    profit: roundMoney(total - costTotal),
    count,
    units,
    byMethod: methodTotals(methodBucket),
    byProduct: [...productBucket.values()].sort((a, b) => b.amount - a.amount).slice(0, 10),
    daily,
  }
}

/** Crea un producto del catálogo. */
const PRODUCT_SORTS = ['name', 'createdAt', 'price', 'stock'] as const
const SALE_SORTS = ['createdAt', 'total', 'memberName'] as const
export type ProductTableQuery = TableQuery & { stock?: string | null }
export type SaleTableQuery = TableQuery & { voided?: string | null }

/** Catálogo paginado en servidor, con búsqueda, filtro de stock y orden. */
export async function listProducts(query: ProductTableQuery = {}): Promise<TableResult<ProductRecord>> {
  const { gymId } = await requireGymContext('products.view')
  const parsed = normalizeTableQuery(query, PRODUCT_SORTS)
  const rows = await db.select().from(products)
    .where(eq(products.gymId, gymId))
    .orderBy(desc(products.isActive), products.name).limit(500)
  const search = parsed.search.toLocaleLowerCase('es')
  const stock = typeof query.stock === 'string' && query.stock !== 'all' ? query.stock : ''
  const filtered = rows.filter(row => {
    if (stock === 'archived' && row.isActive) return false
    if (stock && stock !== 'archived' && !row.isActive) return false
    if (stock === 'low' && stockState(row.stock, row.minStock) !== 'low') return false
    if (stock === 'out' && stockState(row.stock, row.minStock) !== 'out') return false
    return !search || `${row.name} ${row.sku ?? ''} ${row.category}`.toLocaleLowerCase('es').includes(search)
  })
  const sorted = [...filtered].sort(compareBy(row => {
    if (parsed.sort === 'name') return row.name
    if (parsed.sort === 'price') return row.price
    if (parsed.sort === 'stock') return row.stock
    return row.createdAt.getTime()
  }, parsed.direction))
  return sliceTable(sorted.map(toProductRecord), parsed)
}

/** Ventas recientes paginadas en servidor, con búsqueda y orden. */
export async function listProductSales(query: SaleTableQuery = {}): Promise<TableResult<ProductSaleRecord>> {
  const { gymId } = await requireGymContext('products.view')
  const parsed = normalizeTableQuery(query, SALE_SORTS)
  const timeZone = (await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1))[0]?.timezone ?? 'America/Lima'
  const from = new Date(`${offsetIsoDate(dateInTimezone(new Date(), timeZone), -220)}T00:00:00Z`)
  const rows = await db.select().from(productSales)
    .where(and(eq(productSales.gymId, gymId), gte(productSales.createdAt, from)))
    .orderBy(desc(productSales.createdAt)).limit(4000)
  const saleIds = rows.map(sale => sale.id)
  const itemRows = saleIds.length
    ? await db.select().from(productSaleItems)
        .where(and(eq(productSaleItems.gymId, gymId), inArray(productSaleItems.saleId, saleIds)))
        .orderBy(productSaleItems.createdAt)
    : []
  const itemsBySale = new Map<string, SaleItemRecord[]>()
  for (const item of itemRows) {
    const entry = itemsBySale.get(item.saleId) ?? []
    entry.push({ id: item.id, productId: item.productId, name: item.name, quantity: item.quantity, unitPrice: item.unitPrice, unitCost: item.unitCost, lineTotal: item.lineTotal })
    itemsBySale.set(item.saleId, entry)
  }
  const search = parsed.search.toLocaleLowerCase('es')
  const voided = query.voided === 'voided' ? 'voided' : query.voided === 'active' ? 'active' : ''
  const filtered = rows.filter(row => {
    if (voided === 'voided' && !row.voidedAt) return false
    if (voided === 'active' && row.voidedAt) return false
    return !search || `${row.memberName} ${row.voidReason ?? ''}`.toLocaleLowerCase('es').includes(search)
  })
  const sorted = [...filtered].sort(compareBy(row => {
    if (parsed.sort === 'total') return row.total
    if (parsed.sort === 'memberName') return row.memberName
    return row.createdAt.getTime()
  }, parsed.direction))
  return sliceTable(sorted.map(row => toSaleRecord(row, itemsBySale.get(row.id) ?? [])), parsed)
}

export async function createProduct(input: {
  name: string
  sku?: string
  category?: string
  price: number
  cost: number
  stock: number
  minStock: number
}): Promise<ProductRecord> {
  const access = await requireGymContext('products.manage')
  const { gymId, userId } = access
  const name = cleanText(input?.name, 80)
  if (name.length < 2) throw new Error('El nombre del producto debe tener al menos 2 caracteres')
  const sku = cleanText(input?.sku, 40).toUpperCase() || null
  const category = cleanText(input?.category, 40) || 'General'
  const price = parseMoney(input?.price)
  const cost = parseMoney(input?.cost)
  const stock = parseStock(input?.stock)
  const minStock = parseStock(input?.minStock)
  if (price === null) throw new Error('El precio debe ser un importe válido')
  if (cost === null) throw new Error('El costo debe ser un importe válido')
  if (stock === null) throw new Error('El stock debe ser un entero mayor o igual a cero')
  if (minStock === null) throw new Error('El stock mínimo debe ser un entero mayor o igual a cero')

  const productId = randomUUID()
  const row = await db.transaction(async tx => {
    if (await findDuplicateSku(tx, gymId, sku)) throw new Error('Ya existe un producto con ese SKU')
    const [created] = await tx.insert(products).values({
      id: productId, gymId, name, sku, category, price, cost, stock, minStock, createdByUserId: userId,
    }).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'product.created',
      entityType: 'product', entityId: productId,
      metadata: { name, sku, category, price, cost, stock, minStock },
    })
    return created
  })

  revalidateRetailViews()
  return toProductRecord(row)
}

/** Edita un producto, su precio, costo, stock o estado. */
export async function updateProduct(id: string, input: {
  name: string
  sku?: string
  category?: string
  price: number
  cost: number
  stock: number
  minStock: number
  isActive?: boolean
}): Promise<ProductRecord> {
  const access = await requireGymContext('products.manage')
  const { gymId, userId } = access
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Producto inválido')
  const name = cleanText(input?.name, 80)
  if (name.length < 2) throw new Error('El nombre del producto debe tener al menos 2 caracteres')
  const sku = cleanText(input?.sku, 40).toUpperCase() || null
  const category = cleanText(input?.category, 40) || 'General'
  const price = parseMoney(input?.price)
  const cost = parseMoney(input?.cost)
  const stock = parseStock(input?.stock)
  const minStock = parseStock(input?.minStock)
  if (price === null) throw new Error('El precio debe ser un importe válido')
  if (cost === null) throw new Error('El costo debe ser un importe válido')
  if (stock === null) throw new Error('El stock debe ser un entero mayor o igual a cero')
  if (minStock === null) throw new Error('El stock mínimo debe ser un entero mayor o igual a cero')

  const row = await db.transaction(async tx => {
    const [current] = await tx.select().from(products)
      .where(and(eq(products.id, id), eq(products.gymId, gymId)))
      .for('update').limit(1)
    if (!current) throw new Error('Producto no encontrado')
    if (await findDuplicateSku(tx, gymId, sku, id)) throw new Error('Ya existe un producto con ese SKU')
    const isActive = typeof input?.isActive === 'boolean' ? input.isActive : current.isActive

    const [updated] = await tx.update(products).set({
      name, sku, category, price, cost, stock, minStock, isActive, updatedAt: new Date(),
    }).where(and(eq(products.id, id), eq(products.gymId, gymId))).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'product.updated',
      entityType: 'product', entityId: id,
      metadata: {
        name,
        price,
        cost,
        stock,
        minStock,
        isActive,
        previousPrice: current.price,
        previousCost: current.cost,
        previousStock: current.stock,
        previousMinStock: current.minStock,
        previousActive: current.isActive,
      },
    })
    return updated
  })

  revalidateRetailViews()
  return toProductRecord(row)
}

/** Archiva o reactiva un producto sin borrar su historial. */
export async function setProductActive(id: string, isActive: boolean): Promise<ProductRecord> {
  const access = await requireGymContext('products.manage')
  const { gymId, userId } = access
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Producto inválido')

  const row = await db.transaction(async tx => {
    const [updated] = await tx.update(products).set({
      isActive: Boolean(isActive), updatedAt: new Date(),
    }).where(and(eq(products.id, id), eq(products.gymId, gymId))).returning()
    if (!updated) throw new Error('Producto no encontrado')
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId,
      action: isActive ? 'product.restored' : 'product.archived',
      entityType: 'product', entityId: id, metadata: { name: updated.name },
    })
    return updated
  })

  revalidateRetailViews()
  return toProductRecord(row)
}

/**
 * Registra una venta de productos. El servidor recalcula precios y totales a
 * partir del catálogo y descuenta el stock dentro de la misma transacción.
 */
export async function registerProductSale(input: {
  items: { productId: string; quantity: number }[]
  method: PaymentMethod
  memberId?: string
  note?: string
}): Promise<ProductSaleRecord> {
  const access = await requireGymContext('products.manage')
  const { gymId, userId } = access
  if (!input || !Array.isArray(input.items)) throw new Error('Agrega al menos un producto a la venta')
  if (!isMethod(input.method)) throw new Error('Método de pago inválido')

  // Une líneas repetidas para no descontar stock dos veces por error.
  const merged = new Map<string, number>()
  for (const item of input.items.slice(0, 40)) {
    const productId = typeof item?.productId === 'string' ? item.productId : ''
    if (!ID_PATTERN.test(productId)) throw new Error('Producto inválido en la venta')
    const quantity = parseQuantity(item?.quantity)
    if (quantity === null) throw new Error('Cada cantidad debe ser un entero entre 1 y 999')
    merged.set(productId, Math.min(999, (merged.get(productId) ?? 0) + quantity))
  }
  if (merged.size === 0) throw new Error('Agrega al menos un producto a la venta')
  const note = cleanText(input?.note, 160)

  const saleId = randomUUID()
  const sale = await db.transaction(async tx => {
    let memberId: string | null = null
    let memberName: string | null = null
    if (typeof input.memberId === 'string' && input.memberId) {
      const [member] = await tx.select({ id: gymMembers.id, name: gymMembers.name }).from(gymMembers)
        .where(and(eq(gymMembers.id, input.memberId), eq(gymMembers.gymId, gymId)))
        .limit(1)
      if (!member) throw new Error('Socio no encontrado')
      memberId = member.id
      memberName = member.name
    }

    const ids = [...merged.keys()]
    const productRows = await tx.select().from(products)
      .where(and(eq(products.gymId, gymId), inArray(products.id, ids)))
      .for('update')
    const byId = new Map(productRows.map(product => [product.id, product]))

    const lines = ids.map(productId => {
      const product = byId.get(productId)
      const quantity = merged.get(productId) ?? 0
      if (!product) throw new Error('Uno de los productos ya no existe')
      if (!product.isActive) throw new Error(`${product.name} está archivado y no se puede vender`)
      if (quantity > product.stock) throw new Error(`${product.name} sólo tiene ${product.stock} unidades disponibles`)
      return { product, quantity }
    })

    const totals = saleTotals(lines.map(line => ({
      unitPrice: line.product.price,
      unitCost: line.product.cost,
      quantity: line.quantity,
    })))
    if (totals.total <= 0) throw new Error('Agrega un producto con precio mayor a cero')

    const [created] = await tx.insert(productSales).values({
      id: saleId, gymId, memberId, memberName,
      total: totals.total, costTotal: totals.costTotal, method: input.method, createdByUserId: userId,
    }).returning()

    const items: SaleItemRecord[] = []
    for (const line of lines) {
      const itemId = randomUUID()
      const amount = lineTotal(line.product.price, line.quantity)
      const item: SaleItemRecord = {
        id: itemId,
        productId: line.product.id,
        name: line.product.name,
        quantity: line.quantity,
        unitPrice: line.product.price,
        unitCost: line.product.cost,
        lineTotal: amount,
      }
      items.push(item)
      await tx.insert(productSaleItems).values({
        id: itemId, gymId, saleId, productId: line.product.id, name: line.product.name,
        quantity: line.quantity, unitPrice: line.product.price, unitCost: line.product.cost, lineTotal: amount,
      })
      await tx.update(products).set({
        stock: remainingStock(line.product.stock, line.quantity),
        updatedAt: new Date(),
      }).where(and(eq(products.id, line.product.id), eq(products.gymId, gymId)))
    }

    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'product_sale.created',
      entityType: 'product_sale', entityId: saleId,
      metadata: {
        total: totals.total,
        costTotal: totals.costTotal,
        method: input.method,
        units: totals.units,
        memberId,
        note: note || null,
        items: items.map(item => `${item.quantity}× ${item.name}`).join(' · '),
      },
    })
    return { row: created, items }
  })

  revalidateRetailViews()
  return toSaleRecord(sale.row, sale.items)
}

/** Anula una venta y repone el stock de sus productos. */
export async function voidProductSale(id: string, reason?: string): Promise<ProductSaleRecord> {
  const access = await requireGymContext('products.manage')
  const { gymId, userId } = access
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Venta inválida')
  const voidReason = cleanText(reason, 200)
  const now = new Date()

  const result = await db.transaction(async tx => {
    const [sale] = await tx.select().from(productSales)
      .where(and(eq(productSales.id, id), eq(productSales.gymId, gymId)))
      .for('update').limit(1)
    if (!sale) throw new Error('Venta no encontrada')
    if (sale.voidedAt) throw new Error('Esta venta ya fue anulada')

    const items = await tx.select().from(productSaleItems)
      .where(and(eq(productSaleItems.gymId, gymId), eq(productSaleItems.saleId, id)))

    // Repone sólo los productos que siguen existiendo; el historial se conserva.
    if (items.length) {
      const productIds = [...new Set(items.map(item => item.productId).filter((value): value is string => Boolean(value)))]
      if (productIds.length) {
        const productRows = await tx.select({ id: products.id, stock: products.stock }).from(products)
          .where(and(eq(products.gymId, gymId), inArray(products.id, productIds)))
          .for('update')
        const stockById = new Map(productRows.map(product => [product.id, product.stock]))
        const restore = new Map<string, number>()
        for (const item of items) {
          if (!item.productId || !stockById.has(item.productId)) continue
          restore.set(item.productId, (restore.get(item.productId) ?? 0) + item.quantity)
        }
        for (const [productId, quantity] of restore) {
          await tx.update(products).set({
            stock: (stockById.get(productId) ?? 0) + quantity,
            updatedAt: now,
          }).where(and(eq(products.id, productId), eq(products.gymId, gymId)))
        }
      }
    }

    const [updated] = await tx.update(productSales).set({
      voidedAt: now, voidReason: voidReason || null, updatedAt: now,
    }).where(and(eq(productSales.id, id), eq(productSales.gymId, gymId))).returning()

    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'product_sale.voided',
      entityType: 'product_sale', entityId: id,
      metadata: {
        total: sale.total,
        method: sale.method,
        reason: voidReason || null,
        restored: items.map(item => `${item.name} +${item.quantity}`).join(' · '),
      },
    })
    return {
      row: updated,
      items: items.map(item => ({
        id: item.id,
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        unitCost: item.unitCost,
        lineTotal: item.lineTotal,
      })),
    }
  })

  revalidateRetailViews()
  return toSaleRecord(result.row, result.items)
}

/**
 * Búsqueda simple de socios para asociar una venta, sin exponer datos de más.
 */
export async function searchMembersForSale(query: string) {
  const access = await requireGymContext('products.manage')
  const term = cleanText(query, 40)
  if (term.length < 2) return []
  const pattern = `%${escapeLike(term)}%`
  return db.select({ id: gymMembers.id, name: gymMembers.name, documentNumber: gymMembers.documentNumber })
    .from(gymMembers)
    .where(and(
      eq(gymMembers.gymId, access.gymId),
      eq(gymMembers.status, 'active'),
      or(ilike(gymMembers.name, pattern), ilike(gymMembers.documentNumber, pattern)),
    ))
    .orderBy(gymMembers.name)
    .limit(8)
}
