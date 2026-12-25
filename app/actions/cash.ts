'use server'

import { and, desc, eq, gte, inArray, isNull, lte, max, ne, or, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { compareBy, normalizeTableQuery, sliceTable, type TableQuery } from '@/lib/pagination'
import { requireGymContext } from '@/lib/gym-context'
import { cashChecks, cashExpenses, cashSessions, gymAuditLogs, gymProfiles, membershipPlans, paymentAllocations, payments, productSales } from '@/lib/db/schema'
import { hashCashPin, isValidCashPin, verifyCashPin } from '@/lib/cash-pin'
import { assertWithinRateLimit } from '@/lib/rate-limit'
import { CASH_PIN_MAX_ATTEMPTS, RATE_LIMIT_WINDOW_MS } from '@/lib/rate-limit-core'
import type { PaymentMethod } from '@/lib/payment-types'
import {
  cashDifference,
  expectedCash,
  roundMoney,
  summarizeReceivables,
  type ReceivableSummary,
} from '@/lib/cash-cycle'
import { dateInTimezone, monthInTimezone, offsetIsoDate } from '@/lib/dashboard-analytics'

const METHODS: PaymentMethod[] = ['cash', 'yape', 'transfer', 'card']
const MAX_AMOUNT = 1_000_000

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type QueryRunner = Pick<typeof db, 'select'>

function isUniqueViolation(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505'
}

export type CashSessionStatus = 'open' | 'closed'

export type CashSessionRecord = {
  id: string
  businessDate: string
  shiftNumber: number
  status: CashSessionStatus
  openingFloat: number
  expectedCash: number
  countedCash: number | null
  difference: number | null
  notes: string | null
  openedAt: string
  closedAt: string | null
  // Efectivo cobrado (membresías + productos) y su parte de tienda.
  cashCollected: number
  retailCash: number
  retailCount: number
  cashExpenses: number
}

export type CashExpenseRecord = {
  id: string
  sessionId: string
  description: string
  amount: number
  createdAt: string
}

export type CashCheckRecord = {
  id: string
  sessionId: string
  expectedCash: number
  countedCash: number
  difference: number
  notes: string | null
  createdAt: string
}

export type MethodTotal = {
  method: PaymentMethod
  amount: number
  count: number
}

export type FinanceOverview = {
  today: string
  timeZone: string
  currency: string
  openSession: CashSessionRecord | null
  openExpenses: CashExpenseRecord[]
  openChecks: CashCheckRecord[]
  suggestedOpeningFloat: number
  cashPinEnabled: boolean
  todayTotals: {
    collectedTotal: number
    cashCollected: number
    retailTotal: number
    retailCount: number
    expensesTotal: number
    expectedCash: number
    paymentsCount: number
    byMethod: MethodTotal[]
  }
  monthlyCollected: { key: string; label: string; amount: number }[]
  collectedThisMonth: number
  recentSessions: CashSessionRecord[]
  receivables: ReceivableSummary
}

export type CollectionReport = {
  days: number
  from: string
  to: string
  collected: number
  invoiced: number
  retailTotal: number
  retailCount: number
  byMethod: MethodTotal[]
  byPlan: { planName: string; amount: number }[]
  voided: { count: number; amount: number }
  daily: { date: string; collected: number; invoiced: number }[]
}

function revalidateCashViews() {
  revalidatePath('/resumen')
  revalidatePath('/finanzas')
}

function parseMoney(value: unknown, allowZero = false): number | null {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return null
  if (allowZero ? numeric < 0 : numeric <= 0) return null
  if (numeric > MAX_AMOUNT) return null
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(numeric))) return null
  return roundMoney(numeric)
}

function localDate(value: Date, timeZone: string) {
  return dateInTimezone(value, timeZone)
}

function methodTotals(bucket: Map<PaymentMethod, { amount: number; count: number }>): MethodTotal[] {
  return METHODS.map(method => {
    const entry = bucket.get(method)
    return { method, amount: roundMoney(entry?.amount ?? 0), count: entry?.count ?? 0 }
  })
}

function addToMethod(bucket: Map<PaymentMethod, { amount: number; count: number }>, method: string, amount: number) {
  const key = (METHODS as string[]).includes(method) ? method as PaymentMethod : 'cash'
  const current = bucket.get(key) ?? { amount: 0, count: 0 }
  bucket.set(key, { amount: roundMoney(current.amount + amount), count: current.count + 1 })
}

function toSessionRecord(
  row: typeof cashSessions.$inferSelect,
  cashCollected: number,
  retailCash: number,
  retailCount: number,
  cashExpensesTotal: number,
): CashSessionRecord {
  return {
    id: row.id,
    businessDate: row.businessDate,
    shiftNumber: row.shiftNumber,
    status: row.status,
    openingFloat: row.openingFloat,
    expectedCash: row.status === 'open'
      ? expectedCash(row.openingFloat, cashCollected, cashExpensesTotal)
      : row.expectedCash,
    countedCash: row.countedCash,
    difference: row.difference,
    notes: row.notes,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    cashCollected: roundMoney(cashCollected),
    retailCash: roundMoney(retailCash),
    retailCount,
    cashExpenses: roundMoney(cashExpensesTotal),
  }
}

type SessionRow = typeof cashSessions.$inferSelect

/** Efectivo real del turno, entre su apertura y su cierre (o ahora si sigue abierto). */
async function cashCollectedForSessionWithTx(tx: QueryRunner, gymId: string, session: Pick<SessionRow, 'openedAt' | 'closedAt'>) {
  const from = session.openedAt
  const to = session.closedAt ?? new Date()
  const [allocationRows, saleRows] = await Promise.all([
    tx.select({ amount: paymentAllocations.amount })
      .from(paymentAllocations)
      .innerJoin(payments, and(eq(payments.id, paymentAllocations.paymentId), eq(payments.gymId, gymId)))
      .where(and(
        eq(paymentAllocations.gymId, gymId),
        eq(paymentAllocations.method, 'cash'),
        ne(payments.status, 'voided'),
        gte(paymentAllocations.createdAt, from),
        lte(paymentAllocations.createdAt, to),
      )),
    tx.select({ total: productSales.total })
      .from(productSales)
      .where(and(
        eq(productSales.gymId, gymId),
        eq(productSales.method, 'cash'),
        isNull(productSales.voidedAt),
        gte(productSales.createdAt, from),
        lte(productSales.createdAt, to),
      )),
  ])
  const allocationTotal = allocationRows.reduce((total, row) => total + row.amount, 0)
  const saleTotal = saleRows.reduce((total, row) => total + row.total, 0)
  return {
    total: roundMoney(allocationTotal + saleTotal),
    retail: roundMoney(saleTotal),
    retailCount: saleRows.length,
  }
}

/** Datos de caja del día, cobros recientes y antigüedad de la deuda. */
export async function getFinanceOverview(): Promise<FinanceOverview> {
  const access = await requireGymContext('finance.view')
  const { gymId } = access
  const timeZone = access.gym.timezone
  const today = localDate(new Date(), timeZone)
  const reportFrom = offsetIsoDate(today, -89)
  const historyFrom = new Date(`${offsetIsoDate(today, -220)}T00:00:00Z`)

  const [allocationRows, saleRows, sessionRows, expenseRows, receivableRows, profileRows, checkRows] = await Promise.all([
    db.select({
      paymentId: paymentAllocations.paymentId,
      amount: paymentAllocations.amount,
      method: paymentAllocations.method,
      createdAt: paymentAllocations.createdAt,
    }).from(paymentAllocations)
      .innerJoin(payments, and(eq(payments.id, paymentAllocations.paymentId), eq(payments.gymId, gymId)))
      .where(and(
        eq(paymentAllocations.gymId, gymId),
        gte(paymentAllocations.createdAt, historyFrom),
        ne(payments.status, 'voided'),
      )),
    db.select({
      total: productSales.total,
      method: productSales.method,
      createdAt: productSales.createdAt,
      voidedAt: productSales.voidedAt,
    }).from(productSales)
      .where(and(
        eq(productSales.gymId, gymId),
        gte(productSales.createdAt, historyFrom),
        isNull(productSales.voidedAt),
      )),
    db.select().from(cashSessions)
      .where(and(
        eq(cashSessions.gymId, gymId),
        or(gte(cashSessions.openedAt, historyFrom), eq(cashSessions.status, 'open')),
      ))
      .orderBy(desc(cashSessions.businessDate), desc(cashSessions.shiftNumber))
      .limit(200),
    db.select().from(cashExpenses)
      .where(and(eq(cashExpenses.gymId, gymId), gte(cashExpenses.createdAt, historyFrom)))
      .orderBy(desc(cashExpenses.createdAt)),
    db.select({ amount: payments.amount, amountPaid: payments.amountPaid, dueDate: payments.dueDate })
      .from(payments)
      .where(and(eq(payments.gymId, gymId), inArray(payments.status, ['pending', 'overdue']))),
    db.select({ cashPinEnabled: gymProfiles.cashPinEnabled }).from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1),
    db.select().from(cashChecks)
      .where(and(eq(cashChecks.gymId, gymId), gte(cashChecks.createdAt, historyFrom)))
      .orderBy(desc(cashChecks.createdAt)),
  ])

  // Cobros por día y mes. Los abonos parciales cuentan como ingreso cuando se
  // reciben, igual que un pago completo; las ventas de tienda se suman aparte.
  const collectedByDate = new Map<string, Map<PaymentMethod, { amount: number; count: number }>>()
  const collectedByMonth = new Map<string, number>()
  const todayPaymentIds = new Set<string>()
  let todayCollected = 0
  let todayCash = 0
  let todayRetail = 0
  let todayRetailCash = 0
  let todaySalesCount = 0

  for (const row of allocationRows) {
    const day = localDate(row.createdAt, timeZone)
    const month = monthInTimezone(row.createdAt, timeZone)
    collectedByMonth.set(month, roundMoney((collectedByMonth.get(month) ?? 0) + row.amount))
    if (day < reportFrom) continue
    const bucket = collectedByDate.get(day) ?? new Map<PaymentMethod, { amount: number; count: number }>()
    addToMethod(bucket, row.method, row.amount)
    collectedByDate.set(day, bucket)
    if (day === today) {
      todayCollected = roundMoney(todayCollected + row.amount)
      todayPaymentIds.add(row.paymentId)
      if (row.method === 'cash') todayCash = roundMoney(todayCash + row.amount)
    }
  }

  for (const sale of saleRows) {
    const day = localDate(sale.createdAt, timeZone)
    const month = monthInTimezone(sale.createdAt, timeZone)
    collectedByMonth.set(month, roundMoney((collectedByMonth.get(month) ?? 0) + sale.total))
    if (day < reportFrom) continue
    const bucket = collectedByDate.get(day) ?? new Map<PaymentMethod, { amount: number; count: number }>()
    addToMethod(bucket, sale.method, sale.total)
    collectedByDate.set(day, bucket)
    if (day === today) {
      todayRetail = roundMoney(todayRetail + sale.total)
      todaySalesCount += 1
      if (sale.method === 'cash') todayRetailCash = roundMoney(todayRetailCash + sale.total)
    }
  }

  const expensesBySession = new Map<string, { total: number; items: CashExpenseRecord[] }>()
  for (const expense of expenseRows) {
    const entry = expensesBySession.get(expense.sessionId) ?? { total: 0, items: [] }
    entry.total = roundMoney(entry.total + expense.amount)
    entry.items.push({
      id: expense.id,
      sessionId: expense.sessionId,
      description: expense.description,
      amount: expense.amount,
      createdAt: expense.createdAt.toISOString(),
    })
    expensesBySession.set(expense.sessionId, entry)
  }

  // Se calcula el efectivo de cada turno en memoria a partir de los cobros ya
  // cargados para el rango, evitando 2 consultas por turno (problema N+1).
  const now = new Date()
  const recentSessions = sessionRows.map(row => {
    const to = row.closedAt ?? now
    let allocationTotal = 0
    for (const allocation of allocationRows) {
      if (allocation.method !== 'cash') continue
      if (allocation.createdAt >= row.openedAt && allocation.createdAt <= to) allocationTotal += allocation.amount
    }
    let retailCash = 0
    let retailCount = 0
    for (const sale of saleRows) {
      if (sale.method !== 'cash' || sale.voidedAt) continue
      if (sale.createdAt >= row.openedAt && sale.createdAt <= to) {
        retailCash += sale.total
        retailCount += 1
      }
    }
    return toSessionRecord(
      row,
      roundMoney(allocationTotal + retailCash),
      roundMoney(retailCash),
      retailCount,
      expensesBySession.get(row.id)?.total ?? 0,
    )
  })
  const openSession = recentSessions.find(session => session.status === 'open') ?? null
  const todaySessions = recentSessions.filter(session => session.businessDate === today)
  const lastClosedToday = [...todaySessions].reverse().find(session => session.status === 'closed')
  const openChecks = openSession
    ? checkRows.filter(check => check.sessionId === openSession.id).map(check => ({
        id: check.id,
        sessionId: check.sessionId,
        expectedCash: check.expectedCash,
        countedCash: check.countedCash,
        difference: check.difference,
        notes: check.notes,
        createdAt: check.createdAt.toISOString(),
      }))
    : []

  const [currentYear, currentMonthNumber] = today.split('-').map(Number)
  const monthlyCollected = Array.from({ length: 6 }, (_, index) => {
    const monthDate = new Date(Date.UTC(currentYear, currentMonthNumber - 1 - (5 - index), 1))
    const key = monthDate.toISOString().slice(0, 7)
    return {
      key,
      label: new Intl.DateTimeFormat('es-PE', { month: 'short', timeZone }).format(new Date(`${key}-15T12:00:00Z`)).replace('.', ''),
      amount: collectedByMonth.get(key) ?? 0,
    }
  })
  const currentMonth = today.slice(0, 7)

  return {
    today,
    timeZone,
    currency: access.gym.currency,
    openSession,
    openExpenses: openSession ? expensesBySession.get(openSession.id)?.items ?? [] : [],
    openChecks,
    suggestedOpeningFloat: roundMoney(openSession?.openingFloat ?? lastClosedToday?.countedCash ?? 0),
    cashPinEnabled: profileRows[0]?.cashPinEnabled ?? false,
    todayTotals: {
      collectedTotal: roundMoney(todayCollected + todayRetail),
      cashCollected: roundMoney(todayCash + todayRetailCash),
      retailTotal: todayRetail,
      retailCount: todaySalesCount,
      expensesTotal: openSession?.cashExpenses ?? 0,
      expectedCash: openSession?.expectedCash ?? roundMoney(todayCash + todayRetailCash),
      paymentsCount: todayPaymentIds.size,
      byMethod: methodTotals(collectedByDate.get(today) ?? new Map()),
    },
    monthlyCollected,
    collectedThisMonth: collectedByMonth.get(currentMonth) ?? 0,
    recentSessions,
    receivables: summarizeReceivables(receivableRows.map(row => ({
      amount: row.amount,
      amountPaid: row.amountPaid,
      dueDate: row.dueDate,
    })), today),
  }
}

/** Reporte de cobranza para 7, 30 o 90 días. */
export async function getCollectionReport(days = 30): Promise<CollectionReport> {
  const access = await requireGymContext('finance.view')
  const { gymId } = access
  const timeZone = access.gym.timezone
  const today = localDate(new Date(), timeZone)
  const safeDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30
  const from = offsetIsoDate(today, -(safeDays - 1))
  const queryFrom = new Date(`${offsetIsoDate(from, -2)}T00:00:00Z`)

  const [allocationRows, createdRows, saleRows, voidedRows, planRows] = await Promise.all([
    db.select({
      amount: paymentAllocations.amount,
      method: paymentAllocations.method,
      createdAt: paymentAllocations.createdAt,
      planId: payments.planId,
    }).from(paymentAllocations)
      .innerJoin(payments, and(eq(payments.id, paymentAllocations.paymentId), eq(payments.gymId, gymId)))
      .where(and(
        eq(paymentAllocations.gymId, gymId),
        gte(paymentAllocations.createdAt, queryFrom),
        ne(payments.status, 'voided'),
      )),
    db.select({ amount: payments.amount, createdAt: payments.createdAt })
      .from(payments)
      .where(and(eq(payments.gymId, gymId), gte(payments.createdAt, queryFrom), ne(payments.status, 'voided'))),
    db.select({ total: productSales.total, method: productSales.method, createdAt: productSales.createdAt })
      .from(productSales)
      .where(and(
        eq(productSales.gymId, gymId),
        gte(productSales.createdAt, queryFrom),
        isNull(productSales.voidedAt),
      )),
    db.select({ amount: payments.amount, voidedAt: payments.voidedAt })
      .from(payments)
      .where(and(eq(payments.gymId, gymId), gte(payments.voidedAt, queryFrom))),
    db.select({ id: membershipPlans.id, name: membershipPlans.name })
      .from(membershipPlans)
      .where(eq(membershipPlans.gymId, gymId)),
  ])

  const planNames = new Map(planRows.map(plan => [plan.id, plan.name]))
  const byMethodBucket = new Map<PaymentMethod, { amount: number; count: number }>()
  const byPlanBucket = new Map<string, number>()
  const collectedByDay = new Map<string, number>()
  const invoicedByDay = new Map<string, number>()
  let collected = 0
  let invoiced = 0
  let retailTotal = 0
  let retailCount = 0

  for (const row of allocationRows) {
    const day = localDate(row.createdAt, timeZone)
    if (day < from || day > today) continue
    collected = roundMoney(collected + row.amount)
    addToMethod(byMethodBucket, row.method, row.amount)
    collectedByDay.set(day, roundMoney((collectedByDay.get(day) ?? 0) + row.amount))
    const planName = row.planId ? planNames.get(row.planId) ?? 'Plan eliminado' : 'Pago general'
    byPlanBucket.set(planName, roundMoney((byPlanBucket.get(planName) ?? 0) + row.amount))
  }

  // Las ventas de tienda son ingreso cobrado y facturado en el mismo momento.
  for (const sale of saleRows) {
    const day = localDate(sale.createdAt, timeZone)
    if (day < from || day > today) continue
    collected = roundMoney(collected + sale.total)
    invoiced = roundMoney(invoiced + sale.total)
    retailTotal = roundMoney(retailTotal + sale.total)
    retailCount += 1
    addToMethod(byMethodBucket, sale.method, sale.total)
    collectedByDay.set(day, roundMoney((collectedByDay.get(day) ?? 0) + sale.total))
    invoicedByDay.set(day, roundMoney((invoicedByDay.get(day) ?? 0) + sale.total))
    byPlanBucket.set('Productos y servicios', roundMoney((byPlanBucket.get('Productos y servicios') ?? 0) + sale.total))
  }

  for (const row of createdRows) {
    const day = localDate(row.createdAt, timeZone)
    if (day < from || day > today) continue
    invoiced = roundMoney(invoiced + row.amount)
    invoicedByDay.set(day, roundMoney((invoicedByDay.get(day) ?? 0) + row.amount))
  }

  let voidedCount = 0
  let voidedAmount = 0
  for (const row of voidedRows) {
    if (!row.voidedAt) continue
    const day = localDate(row.voidedAt, timeZone)
    if (day < from || day > today) continue
    voidedCount += 1
    voidedAmount = roundMoney(voidedAmount + row.amount)
  }

  const daily = Array.from({ length: safeDays }, (_, index) => {
    const day = offsetIsoDate(from, index)
    return {
      date: day,
      collected: collectedByDay.get(day) ?? 0,
      invoiced: invoicedByDay.get(day) ?? 0,
    }
  })

  return {
    days: safeDays,
    from,
    to: today,
    collected,
    invoiced,
    retailTotal,
    retailCount,
    byMethod: methodTotals(byMethodBucket),
    byPlan: [...byPlanBucket.entries()]
      .map(([planName, amount]) => ({ planName, amount }))
      .sort((a, b) => b.amount - a.amount),
    voided: { count: voidedCount, amount: voidedAmount },
    daily,
  }
}

/** Abre la caja del día con un fondo inicial. */
export async function openCashSession(input: { openingFloat: number; notes?: string }): Promise<CashSessionRecord> {
  const access = await requireGymContext('finance.manage')
  const { gymId, userId } = access
  const openingFloat = parseMoney(input?.openingFloat, true)
  if (openingFloat === null) throw new Error('El fondo inicial debe ser un importe válido')
  const notes = typeof input?.notes === 'string' ? input.notes.trim().slice(0, 240) : ''
  const businessDate = localDate(new Date(), access.gym.timezone)
  const sessionId = randomUUID()

  let row
  try {
    row = await db.transaction(async tx => {
      // Bloqueo por gimnasio para evitar dos turnos abiertos en carreras concurrentes.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gymId}))`)
      const [open] = await tx.select({ id: cashSessions.id }).from(cashSessions)
        .where(and(eq(cashSessions.gymId, gymId), eq(cashSessions.status, 'open'))).limit(1)
      if (open) throw new Error('Ya hay una caja abierta. Ciérrala antes de abrir otra.')
      const [shiftRow] = await tx.select({ value: max(cashSessions.shiftNumber) }).from(cashSessions)
        .where(and(eq(cashSessions.gymId, gymId), eq(cashSessions.businessDate, businessDate)))
      const shiftNumber = Number(shiftRow?.value ?? 0) + 1

      const [created] = await tx.insert(cashSessions).values({
        id: sessionId,
        gymId,
        businessDate,
        shiftNumber,
        openingFloat,
        expectedCash: openingFloat,
        notes: notes || null,
        openedByUserId: userId,
      }).returning()
      await tx.insert(gymAuditLogs).values({
        id: randomUUID(), gymId, actorUserId: userId, action: 'cash.session_opened',
        entityType: 'cash_session', entityId: sessionId,
        metadata: { businessDate, shiftNumber, openingFloat, notes: notes || null },
      })
      return created
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new Error('Ya hay una caja abierta. Ciérrala antes de abrir otra.')
    }
    throw error
  }

  revalidateCashViews()
  return toSessionRecord(row, 0, 0, 0, 0)
}

export type CashTableQuery = TableQuery
export type CashSessionTableQuery = TableQuery
export type CashDailyTableQuery = TableQuery & { days?: number }
const CASH_SESSION_SORTS = ['businessDate', 'expectedCash', 'difference', 'status'] as const
const CASH_DAILY_SORTS = ['date', 'collected', 'invoiced'] as const

/** Listado paginado de cierres/turnos de caja. */
export async function listCashSessions(query: CashSessionTableQuery = {}) {
  const overview = await getFinanceOverview()
  const parsed = normalizeTableQuery(query, CASH_SESSION_SORTS)
  const search = parsed.search.toLocaleLowerCase('es')
  const filtered = overview.recentSessions.filter(session => {
    if (!search) return true
    return `${session.businessDate} turno ${session.shiftNumber} ${session.status} ${session.notes ?? ''}`.toLocaleLowerCase('es').includes(search)
  })
  const sorted = [...filtered].sort(compareBy(session => {
    switch (parsed.sort) {
      case 'expectedCash': return session.expectedCash
      case 'difference': return session.difference ?? -999999
      case 'status': return session.status
      case 'businessDate':
      default: return session.businessDate
    }
  }, parsed.direction))
  return sliceTable(sorted, parsed)
}

/** Listado paginado del detalle diario de cobranza. */
export async function listCashDaily(query: CashDailyTableQuery = {}) {
  const days = [7, 30, 90].includes(Number(query.days)) ? Number(query.days) : 30
  const report = await getCollectionReport(days)
  const parsed = normalizeTableQuery(query, CASH_DAILY_SORTS)
  const search = parsed.search.toLocaleLowerCase('es')
  const items = report.daily.slice().reverse().filter(day => !search || day.date.includes(search))
  const sorted = [...items].sort(compareBy(day => {
    switch (parsed.sort) {
      case 'collected': return day.collected
      case 'invoiced': return day.invoiced
      case 'date':
      default: return day.date
    }
  }, parsed.direction))
  return { ...sliceTable(sorted, parsed), days: report.days }
}

/** Registra un egreso o retiro de efectivo sobre la caja abierta. */
export async function addCashExpense(input: { description: string; amount: number }): Promise<CashExpenseRecord> {
  const access = await requireGymContext('finance.manage')
  const { gymId, userId } = access
  const description = typeof input?.description === 'string' ? input.description.trim().slice(0, 160) : ''
  const amount = parseMoney(input?.amount)
  if (!description) throw new Error('Describe el egreso de caja')
  if (amount === null) throw new Error('El egreso debe ser un importe válido')

  const row = await db.transaction(async tx => {
    const [session] = await tx.select({ id: cashSessions.id }).from(cashSessions)
      .where(and(eq(cashSessions.gymId, gymId), eq(cashSessions.status, 'open')))
      .orderBy(desc(cashSessions.openedAt)).for('update').limit(1)
    if (!session) throw new Error('Abre la caja antes de registrar egresos')

    const expenseId = randomUUID()
    const [created] = await tx.insert(cashExpenses).values({
      id: expenseId, gymId, sessionId: session.id, description, amount, createdByUserId: userId,
    }).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'cash.expense_added',
      entityType: 'cash_session', entityId: session.id,
      metadata: { expenseId, description, amount },
    })
    return created
  })

  revalidateCashViews()
  return {
    id: row.id,
    sessionId: row.sessionId,
    description: row.description,
    amount: row.amount,
    createdAt: row.createdAt.toISOString(),
  }
}

/** Cierra la caja y congela el efectivo esperado, lo contado y la diferencia. */
export async function closeCashSession(input: { countedCash: number; notes?: string }): Promise<CashSessionRecord> {
  const access = await requireGymContext('finance.manage')
  const { gymId, userId } = access
  const countedCash = parseMoney(input?.countedCash, true)
  if (countedCash === null) throw new Error('El monto contado debe ser un importe válido')
  const notes = typeof input?.notes === 'string' ? input.notes.trim().slice(0, 240) : ''
  let cashCollectedResult = 0
  let retailCashResult = 0
  let retailCountResult = 0
  let cashExpensesResult = 0

  const row = await db.transaction(async tx => {
    const [session] = await tx.select().from(cashSessions)
      .where(and(eq(cashSessions.gymId, gymId), eq(cashSessions.status, 'open')))
      .orderBy(desc(cashSessions.openedAt)).for('update').limit(1)
    if (!session) throw new Error('No hay una caja abierta para cerrar')

    const [expenseRows, cashTotals] = await Promise.all([
      tx.select({ amount: cashExpenses.amount }).from(cashExpenses)
        .where(and(eq(cashExpenses.gymId, gymId), eq(cashExpenses.sessionId, session.id))),
      cashCollectedForSessionWithTx(tx, gymId, session),
    ])
    const cashCollected = cashTotals.total
    const cashExpensesTotal = roundMoney(expenseRows.reduce((total, expense) => total + expense.amount, 0))
    cashCollectedResult = cashCollected
    retailCashResult = cashTotals.retail
    retailCountResult = cashTotals.retailCount
    cashExpensesResult = cashExpensesTotal
    const expected = expectedCash(session.openingFloat, cashCollected, cashExpensesTotal)
    const difference = cashDifference(countedCash, expected)
    const closedAt = new Date()

    const [updated] = await tx.update(cashSessions).set({
      status: 'closed',
      expectedCash: expected,
      countedCash,
      difference,
      notes: notes || session.notes,
      closedByUserId: userId,
      closedAt,
      updatedAt: closedAt,
    }).where(and(eq(cashSessions.id, session.id), eq(cashSessions.gymId, gymId))).returning()

    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'cash.session_closed',
      entityType: 'cash_session', entityId: session.id,
      metadata: {
        businessDate: session.businessDate,
        openingFloat: session.openingFloat,
        cashCollected,
        cashExpenses: cashExpensesTotal,
        expectedCash: expected,
        countedCash,
        difference,
        notes: notes || session.notes,
      },
    })
    return updated
  })

  revalidateCashViews()
  return toSessionRecord(row, cashCollectedResult, retailCashResult, retailCountResult, cashExpensesResult)
}

/** Arqueo intermedio: registra el efectivo contado sin cerrar el turno. */
export async function recordCashCheck(input: { countedCash: number; notes?: string }): Promise<CashCheckRecord> {
  const access = await requireGymContext('finance.manage')
  const { gymId, userId } = access
  const countedCash = parseMoney(input?.countedCash, true)
  if (countedCash === null) throw new Error('El monto contado debe ser un importe válido')
  const notes = typeof input?.notes === 'string' ? input.notes.trim().slice(0, 240) : ''

  const row = await db.transaction(async tx => {
    const [session] = await tx.select().from(cashSessions)
      .where(and(eq(cashSessions.gymId, gymId), eq(cashSessions.status, 'open')))
      .orderBy(desc(cashSessions.openedAt)).for('update').limit(1)
    if (!session) throw new Error('Abre la caja antes de registrar un arqueo')
    const [expenseRows, cashTotals] = await Promise.all([
      tx.select({ amount: cashExpenses.amount }).from(cashExpenses)
        .where(and(eq(cashExpenses.gymId, gymId), eq(cashExpenses.sessionId, session.id))),
      cashCollectedForSessionWithTx(tx, gymId, session),
    ])
    const expected = expectedCash(
      session.openingFloat,
      cashTotals.total,
      roundMoney(expenseRows.reduce((total, expense) => total + expense.amount, 0)),
    )
    const checkId = randomUUID()
    const [created] = await tx.insert(cashChecks).values({
      id: checkId, gymId, sessionId: session.id, expectedCash: expected,
      countedCash, difference: cashDifference(countedCash, expected),
      notes: notes || null, createdByUserId: userId,
    }).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'cash.check_recorded',
      entityType: 'cash_session', entityId: session.id,
      metadata: { checkId, expectedCash: expected, countedCash, notes: notes || null },
    })
    return created
  })

  revalidateCashViews()
  return {
    id: row.id, sessionId: row.sessionId, expectedCash: row.expectedCash,
    countedCash: row.countedCash, difference: row.difference, notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  }
}

/** Configura o desactiva el PIN que protege la edición de cierres. */
export async function configureCashPin(input: { pin: string | null }) {
  const access = await requireGymContext('settings.manage')
  if (access.role !== 'gym_admin') throw new Error('Sólo un administrador puede configurar el PIN de caja')
  if (input?.pin === null || input?.pin === '') {
    await db.update(gymProfiles).set({ cashPinHash: null, cashPinEnabled: false, updatedAt: new Date() }).where(eq(gymProfiles.id, access.gymId))
    revalidatePath('/configuracion')
    revalidateCashViews()
    return { enabled: false }
  }
  if (!isValidCashPin(input?.pin)) throw new Error('El PIN debe tener entre 4 y 8 dígitos')
  const hash = await hashCashPin(input.pin)
  await db.update(gymProfiles).set({ cashPinHash: hash, cashPinEnabled: true, updatedAt: new Date() }).where(eq(gymProfiles.id, access.gymId))
  revalidatePath('/configuracion')
  revalidateCashViews()
  return { enabled: true }
}

/**
 * Corrige un cierre ya guardado. Exige el PIN de caja configurado y nunca
 * recalcula el esperado: conserva el snapshot del momento del cierre.
 */
export async function updateClosedCashSession(input: { sessionId: string; pin: string; countedCash?: number; notes?: string }): Promise<CashSessionRecord> {
  const access = await requireGymContext('finance.manage')
  const { gymId, userId } = access
  const sessionId = typeof input?.sessionId === 'string' ? input.sessionId : ''
  if (!/^[\da-f-]{36}$/i.test(sessionId)) throw new Error('Cierre inválido')

  const [profile] = await db.select({ cashPinHash: gymProfiles.cashPinHash, cashPinEnabled: gymProfiles.cashPinEnabled })
    .from(gymProfiles).where(eq(gymProfiles.id, gymId)).limit(1)
  if (!profile?.cashPinEnabled || !profile.cashPinHash) throw new Error('Configura un PIN de caja para corregir cierres')
  await assertWithinRateLimit(
    'cash-pin',
    userId,
    CASH_PIN_MAX_ATTEMPTS,
    RATE_LIMIT_WINDOW_MS,
    'Demasiados intentos con el PIN de caja. Espera unos minutos antes de volver a intentarlo.',
  )
  if (!await verifyCashPin(profile.cashPinHash, typeof input?.pin === 'string' ? input.pin : '')) throw new Error('PIN de caja incorrecto')

  const hasCount = input?.countedCash !== undefined
  const countedCash = hasCount ? parseMoney(input.countedCash, true) : null
  if (hasCount && countedCash === null) throw new Error('El monto contado debe ser un importe válido')
  const notes = typeof input?.notes === 'string' ? input.notes.trim().slice(0, 240) : ''

  const row = await db.transaction(async tx => {
    const [session] = await tx.select().from(cashSessions)
      .where(and(eq(cashSessions.id, sessionId), eq(cashSessions.gymId, gymId), eq(cashSessions.status, 'closed')))
      .for('update').limit(1)
    if (!session) throw new Error('El cierre no existe o ya no está cerrado')
    const nextCounted = countedCash ?? session.countedCash ?? 0
    const [updated] = await tx.update(cashSessions).set({
      countedCash: nextCounted,
      difference: cashDifference(nextCounted, session.expectedCash),
      notes: notes || session.notes,
      updatedAt: new Date(),
    }).where(and(eq(cashSessions.id, sessionId), eq(cashSessions.gymId, gymId))).returning()
    await tx.insert(gymAuditLogs).values({
      id: randomUUID(), gymId, actorUserId: userId, action: 'cash.session_corrected',
      entityType: 'cash_session', entityId: sessionId,
      metadata: {
        previousCountedCash: session.countedCash, countedCash: nextCounted,
        expectedCash: session.expectedCash, notes: notes || session.notes,
      },
    })
    return updated
  })

  revalidateCashViews()
  return toSessionRecord(row, 0, 0, 0, 0)
}

