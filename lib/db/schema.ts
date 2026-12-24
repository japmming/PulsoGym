import { boolean, char, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('emailVerified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
})

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text('ipAddress'),
  userAgent: text('userAgent'),
  userId: text('userId').notNull(),
}, (table) => [index('session_user_idx').on(table.userId)])

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('accountId').notNull(),
  providerId: text('providerId').notNull(),
  userId: text('userId').notNull(),
  accessToken: text('accessToken'),
  refreshToken: text('refreshToken'),
  idToken: text('idToken'),
  accessTokenExpiresAt: timestamp('accessTokenExpiresAt', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refreshTokenExpiresAt', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('account_user_idx').on(table.userId)])

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).defaultNow(),
})

export const membershipPlans = pgTable('membership_plans', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  price: numeric('price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  durationDays: integer('duration_days').notNull(),
  classCredits: integer('class_credits'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('membership_plans_user_created_idx').on(table.userId, table.createdAt), index('membership_plans_gym_created_idx').on(table.gymId, table.createdAt)])

export const gymMembers = pgTable('gym_members', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  name: text('name').notNull(),
  documentNumber: text('documentNumber'),
  phone: text('phone'),
  birthDate: date('birth_date', { mode: 'string' }),
  email: text('email'),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('gym_members_user_created_idx').on(table.userId, table.createdAt), index('gym_members_gym_created_idx').on(table.gymId, table.createdAt)])

export const memberMemberships = pgTable('member_memberships', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  memberId: text('memberId'),
  memberName: text('member_name').notNull(),
  planId: text('plan_id').notNull(),
  creditsUsed: integer('credits_used').notNull().default(0),
  startsOn: date('starts_on', { mode: 'string' }).notNull(),
  endsOn: date('ends_on', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('active'),
  pausedOn: date('paused_on', { mode: 'string' }),
  pausedUntil: date('paused_until', { mode: 'string' }),
  canceledAt: timestamp('canceledAt', { withTimezone: true }),
  cancelReason: text('cancel_reason'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('member_memberships_user_created_idx').on(table.userId, table.createdAt), index('member_memberships_user_member_idx').on(table.userId, table.memberId), index('member_memberships_gym_created_idx').on(table.gymId, table.createdAt), index('member_memberships_gym_member_idx').on(table.gymId, table.memberId), index('member_memberships_gym_status_idx').on(table.gymId, table.status)])

export const classSessions = pgTable('class_sessions', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  name: text('name').notNull(),
  coach: text('coach').notNull(),
  startsAt: timestamp('startsAt', { withTimezone: true }).notNull(),
  durationMinutes: integer('durationMinutes').notNull(),
  capacity: integer('capacity').notNull(),
  category: text('category').notNull().default('FUERZA'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('class_sessions_user_starts_idx').on(table.userId, table.startsAt), index('class_sessions_gym_starts_idx').on(table.gymId, table.startsAt)])

export const classReservations = pgTable('class_reservations', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  sessionId: text('sessionId').notNull(),
  // Identidad del socio cuando la reserva se crea desde el portal del socio.
  memberId: text('member_id'),
  memberName: text('memberName').notNull(),
  status: text('status').notNull().default('booked'),
  // Indica si esta reserva descontó un crédito de la membresía del socio.
  creditsCharged: boolean('credits_charged').notNull().default(false),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('class_reservations_user_session_status_idx').on(table.userId, table.sessionId, table.status), index('class_reservations_gym_session_status_idx').on(table.gymId, table.sessionId, table.status), index('class_reservations_gym_member_idx').on(table.gymId, table.memberId)])

export const checkinRecords = pgTable('checkin_records', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  membershipId: text('membershipId').notNull(),
  memberName: text('memberName').notNull(),
  checkedAt: timestamp('checkedAt', { withTimezone: true }).notNull().defaultNow(),
  localDate: date('localDate', { mode: 'string' }).notNull(),
}, (table) => [
  index('checkin_records_user_checked_idx').on(table.userId, table.checkedAt),
  index('checkin_records_membership_day_idx').on(table.userId, table.membershipId, table.localDate),
  index('checkin_records_gym_checked_idx').on(table.gymId, table.checkedAt),
  index('checkin_records_gym_membership_day_idx').on(table.gymId, table.membershipId, table.localDate),
])

export const gymProfiles = pgTable('gym_profiles', {
  id: text('id').primaryKey(),
  cashPinHash: text('cash_pin_hash'),
  cashPinEnabled: boolean('cash_pin_enabled').notNull().default(false),
  userId: text('userId').notNull().unique(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  currency: char('currency', { length: 3 }).notNull().default('PEN'),
  timezone: text('timezone').notNull().default('America/Lima'),
  phone: text('phone'),
  address: text('address'),
  logoUrl: text('logo_url'),
  openingHours: jsonb('opening_hours').$type<{ weekdays: string; weekends: string }>().notNull().default({ weekdays: '06:00–22:00', weekends: '08:00–18:00' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const gymMemberships = pgTable('gym_memberships', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  role: text('role').$type<'gym_admin' | 'staff' | 'member'>().notNull(),
  // Configuración explícita de accesos para staff. null = valores por defecto.
  permissions: jsonb('permissions').$type<string[] | null>(),
  isActive: boolean('isActive').notNull().default(true),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('gym_memberships_user_active_idx').on(table.userId, table.isActive),
  index('gym_memberships_gym_active_idx').on(table.gymId, table.isActive),
])

export const payments = pgTable('payments', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  userId: text('userId').notNull(),
  memberName: text('memberName').notNull(),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  // Importe ya cobrado. Permite abonos parciales sin marcar el pago como pagado.
  amountPaid: numeric('amountPaid', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  currency: char('currency', { length: 3 }).notNull().default('PEN'),
  method: text('method').notNull(),
  status: text('status').notNull().default('paid'),
  dueDate: date('dueDate', { mode: 'string' }),
  paidAt: timestamp('paidAt', { withTimezone: true }),
  reference: text('reference'),
  memberId: text('memberId'),
  planId: text('planId'),
  startsOn: date('startsOn', { mode: 'string' }),
  membershipId: text('membershipId'),
  // Anulación: se conserva la fila y su historial contable.
  voidedAt: timestamp('voidedAt', { withTimezone: true }),
  voidReason: text('voidReason'),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('payments_user_created_idx').on(table.userId, table.createdAt), index('payments_user_member_idx').on(table.userId, table.memberId), index('payments_gym_created_idx').on(table.gymId, table.createdAt), index('payments_gym_member_idx').on(table.gymId, table.memberId), index('payments_gym_status_idx').on(table.gymId, table.status), index('payments_gym_due_date_idx').on(table.gymId, table.dueDate)])

export const paymentAllocations = pgTable('payment_allocations', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  paymentId: text('paymentId').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  method: text('method').notNull(),
  note: text('note'),
  createdByUserId: text('createdByUserId').notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('payment_allocations_gym_payment_idx').on(table.gymId, table.paymentId),
  index('payment_allocations_gym_created_idx').on(table.gymId, table.createdAt),
])

/**
 * Cierre de caja diario.
 *
 * El efectivo esperado se calcula con la apertura, los cobros en efectivo del
 * día y los egresos, y se congela al cerrar junto con el monto contado y la
 * diferencia para conservar el arqueo aunque luego se anule un pago.
 */
export const cashSessions = pgTable('cash_sessions', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  businessDate: date('businessDate', { mode: 'string' }).notNull(),
  shiftNumber: integer('shift_number').notNull().default(1),
  status: text('status').$type<'open' | 'closed'>().notNull().default('open'),
  openingFloat: numeric('openingFloat', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  expectedCash: numeric('expectedCash', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  countedCash: numeric('countedCash', { precision: 12, scale: 2, mode: 'number' }),
  difference: numeric('difference', { precision: 12, scale: 2, mode: 'number' }),
  notes: text('notes'),
  openedByUserId: text('openedByUserId').notNull(),
  closedByUserId: text('closedByUserId'),
  openedAt: timestamp('openedAt', { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp('closedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('cash_sessions_gym_date_shift_idx').on(table.gymId, table.businessDate, table.shiftNumber),
  index('cash_sessions_gym_status_idx').on(table.gymId, table.status),
])

/** Arqueos intermedios de un turno abierto, sin cerrar la caja. */
export const cashChecks = pgTable('cash_checks', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  sessionId: text('sessionId').notNull(),
  expectedCash: numeric('expectedCash', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  countedCash: numeric('countedCash', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  difference: numeric('difference', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  notes: text('notes'),
  createdByUserId: text('createdByUserId').notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('cash_checks_gym_session_idx').on(table.gymId, table.sessionId, table.createdAt)])

/** Egresos o retiros manuales que descuentan del efectivo esperado. */
export const cashExpenses = pgTable('cash_expenses', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  sessionId: text('sessionId').notNull(),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  createdByUserId: text('createdByUserId').notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('cash_expenses_gym_session_idx').on(table.gymId, table.sessionId),
  index('cash_expenses_gym_created_idx').on(table.gymId, table.createdAt),
])

/**
 * Catálogo de productos de tienda (bebidas, suplementos, merchandising).
 *
 * `stock` se descuenta al vender y se repone al anular la venta. Los productos
 * no se eliminan: se archivan con `isActive = false` para conservar el historial.
 */
export const products = pgTable('products', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  name: text('name').notNull(),
  sku: text('sku'),
  category: text('category').notNull().default('General'),
  price: numeric('price', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  cost: numeric('cost', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  stock: integer('stock').notNull().default(0),
  minStock: integer('minStock').notNull().default(0),
  isActive: boolean('isActive').notNull().default(true),
  createdByUserId: text('createdByUserId').notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('products_gym_sku_idx').on(table.gymId, table.sku),
  index('products_gym_active_idx').on(table.gymId, table.isActive),
  index('products_gym_name_idx').on(table.gymId, table.name),
])

/**
 * Venta de productos (POS). El importe y el costo se congelan en la venta para
 * que los reportes no cambien si luego se edita el catálogo.
 */
export const productSales = pgTable('product_sales', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  memberId: text('memberId'),
  memberName: text('memberName'),
  total: numeric('total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  costTotal: numeric('costTotal', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  method: text('method').notNull(),
  createdByUserId: text('createdByUserId').notNull(),
  voidedAt: timestamp('voidedAt', { withTimezone: true }),
  voidReason: text('voidReason'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('product_sales_gym_created_idx').on(table.gymId, table.createdAt),
  index('product_sales_gym_method_idx').on(table.gymId, table.method),
  index('product_sales_gym_voided_created_idx').on(table.gymId, table.voidedAt, table.createdAt),
])

/** Detalle de una venta con nombre, precio y costo capturados al momento. */
export const productSaleItems = pgTable('product_sale_items', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  saleId: text('saleId').notNull(),
  productId: text('productId'),
  name: text('name').notNull(),
  quantity: integer('quantity').notNull(),
  unitPrice: numeric('unitPrice', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  unitCost: numeric('unitCost', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  lineTotal: numeric('lineTotal', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('product_sale_items_gym_sale_idx').on(table.gymId, table.saleId),
  index('product_sale_items_gym_product_idx').on(table.gymId, table.productId),
])

export const memberPortalCodes = pgTable('member_portal_codes', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  memberId: text('memberId').notNull(),
  createdByUserId: text('createdByUserId').notNull(),
  // Sólo guardamos el hash: el código en claro se muestra una única vez.
  codeHash: text('code_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  usedByUserId: text('used_by_user_id'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('member_portal_codes_gym_member_idx').on(table.gymId, table.memberId),
  index('member_portal_codes_expires_idx').on(table.expiresAt),
])

export const memberPortalLinks = pgTable('member_portal_links', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  memberId: text('memberId').notNull(),
  userId: text('userId').notNull(),
  // Revocar el acceso del socio conserva la fila para auditoría.
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('member_portal_links_member_idx').on(table.memberId),
  uniqueIndex('member_portal_links_user_gym_idx').on(table.gymId, table.userId),
  index('member_portal_links_user_idx').on(table.userId),
])

export const saasSubscriptions = pgTable('saas_subscriptions', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull().unique(),
  planId: text('planId').notNull(),
  status: text('status').$type<'trialing' | 'active' | 'past_due' | 'canceled'>().notNull().default('trialing'),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  // Cobro automático con la suscripción recurrente de Culqi. La tarjeta se
  // guarda en Culqi; aquí sólo conservamos las referencias y los datos visibles.
  autoRenewEnabled: boolean('auto_renew_enabled').notNull().default(false),
  providerCustomerId: text('provider_customer_id'),
  providerCardId: text('provider_card_id'),
  providerCardBrand: text('provider_card_brand'),
  providerCardLast4: text('provider_card_last4'),
  providerPlanId: text('provider_plan_id'),
  providerSubscriptionId: text('provider_subscription_id'),
  providerSubscriptionStatus: text('provider_subscription_status'),
  providerNextChargeAt: timestamp('provider_next_charge_at', { withTimezone: true }),
  providerCanceledAt: timestamp('provider_canceled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('saas_subscriptions_status_idx').on(table.status),
  uniqueIndex('saas_subscriptions_provider_subscription_idx').on(table.providerSubscriptionId),
])

export const saasInvoices = pgTable('saas_invoices', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  planId: text('planId').notNull(),
  planName: text('plan_name').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  currency: char('currency', { length: 3 }).notNull().default('PEN'),
  status: text('status').$type<'pending' | 'paid' | 'void' | 'refunded'>().notNull().default('pending'),
  periodStart: date('period_start', { mode: 'string' }).notNull(),
  periodEnd: date('period_end', { mode: 'string' }).notNull(),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  reference: text('reference').notNull().unique(),
  provider: text('provider'),
  providerPreferenceId: text('provider_preference_id'),
  providerPaymentId: text('provider_payment_id'),
  checkoutUrl: text('checkout_url'),
  paymentMethod: text('payment_method'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('saas_invoices_gym_created_idx').on(table.gymId, table.createdAt),
  index('saas_invoices_gym_status_idx').on(table.gymId, table.status),
  uniqueIndex('saas_invoices_provider_payment_idx').on(table.providerPaymentId),
])

export const saasPaymentEvents = pgTable('saas_payment_events', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  eventId: text('event_id').notNull().unique(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  gymId: text('gym_id'),
  invoiceId: text('invoice_id'),
  providerPaymentId: text('provider_payment_id'),
  outcome: text('outcome'),
  processingError: text('processing_error'),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('saas_payment_events_provider_created_idx').on(table.provider, table.createdAt),
  index('saas_payment_events_invoice_idx').on(table.invoiceId),
])

export const gymAuditLogs = pgTable('gym_audit_logs', {
  id: text('id').primaryKey(),
  gymId: text('gymId').notNull(),
  actorUserId: text('actorUserId').notNull(),
  action: text('action').notNull(),
  entityType: text('entityType').notNull(),
  entityId: text('entityId'),
  metadata: jsonb('metadata').$type<Record<string, string | number | boolean | null>>().notNull().default({}),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('gym_audit_logs_gym_created_idx').on(table.gymId, table.createdAt), index('gym_audit_logs_actor_created_idx').on(table.actorUserId, table.createdAt)])
