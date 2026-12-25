/**
 * Integración con Culqi Checkout (tarjeta y Yape).
 *
 * El checkout se abre en el navegador del gimnasio con la llave pública y
 * devuelve un token de un solo uso. El cargo se crea siempre en el servidor con
 * la llave secreta, nunca desde el navegador, y lleva la factura en `metadata`
 * para poder conciliarla sin ambigüedad.
 *
 * Culqi no firma sus webhooks con HMAC: se protegen con Basic Auth opcional y,
 * sobre todo, reconsultando el cargo a la API oficial antes de activar nada.
 */
import { timingSafeEqual } from 'node:crypto'
import type { PaymentOutcome, ProviderPayment } from './mercadopago'

export const CULQI_PROVIDER = 'culqi'
export const CULQI_API = 'https://api.culqi.com'
/** Culqi exige un mínimo de S/ 6.00 (600 céntimos) por operación. */
export const CULQI_MIN_AMOUNT_CENTS = 600
export const CULQI_MAX_AMOUNT_CENTS = 9_999_900

const CHARGE_ID_PATTERN = /^chr_[A-Za-z0-9_]{8,80}$/
const TOKEN_ID_PATTERN = /^(tkn|ype)_(test|live)_[A-Za-z0-9]{6,80}$/
const CUSTOMER_ID_PATTERN = /^cus_(test|live)_[A-Za-z0-9]{6,80}$/
const CARD_ID_PATTERN = /^crd_(test|live)_[A-Za-z0-9]{6,80}$/
const PLAN_ID_PATTERN = /^pln_(test|live)_[A-Za-z0-9]{6,80}$/
const SUBSCRIPTION_ID_PATTERN = /^sxn_(test|live)_[A-Za-z0-9]{6,80}$/

function envValue(name: string) {
  return process.env[name]?.trim() ?? ''
}

export function culqiPublicKey() {
  return envValue('CULQI_PUBLIC_KEY') || envValue('NEXT_PUBLIC_CULQI_PUBLIC_KEY')
}

/** La API (cargos y conciliación) sólo necesita la llave secreta. */
export function culqiApiConfigured() {
  return Boolean(envValue('CULQI_SECRET_KEY'))
}

/** El pago en línea necesita además la llave pública para abrir el checkout. */
export function culqiConfigured() {
  return culqiApiConfigured() && Boolean(culqiPublicKey())
}

export function culqiWebhookConfigured() {
  return Boolean(envValue('CULQI_WEBHOOK_USER') && envValue('CULQI_WEBHOOK_PASSWORD'))
}

export function isCulqiChargeId(value: string) {
  return CHARGE_ID_PATTERN.test(value.trim())
}

export function isCulqiTokenId(value: string) {
  return TOKEN_ID_PATTERN.test(value.trim())
}

export function isCulqiCustomerId(value: string) {
  return CUSTOMER_ID_PATTERN.test(value.trim())
}

export function isCulqiCardId(value: string) {
  return CARD_ID_PATTERN.test(value.trim())
}

export function isCulqiPlanId(value: string) {
  return PLAN_ID_PATTERN.test(value.trim())
}

export function isCulqiSubscriptionId(value: string) {
  return SUBSCRIPTION_ID_PATTERN.test(value.trim())
}

/**
 * La misma notificación puede repetirse; el detalle del resultado evita perder
 * cambios de estado del mismo cargo.
 */
export function culqiEventId(chargeId: string, outcome: PaymentOutcome) {
  return `charge:${chargeId.trim()}:${outcome}`
}

/** Eventos de ciclo de vida que no representan un cargo. */
export function culqiSubscriptionEventId(subscriptionId: string, eventType: string) {
  return `subscription:${subscriptionId.trim()}:${eventType}`
}

/**
 * El mismo cargo puede llegar como `charge.*` y como `subscription.charge.*`.
 * Se usa un prefijo distinto para que el primero no bloquee la conciliación
 * recurrente (que no siempre trae `metadata.invoice_id`).
 */
export function culqiRecurringChargeEventId(chargeId: string, outcome: PaymentOutcome) {
  return `subscription-charge:${chargeId.trim()}:${outcome}`
}

/** La recurrencia de Culqi sólo opera con tarjeta; Yape no se puede guardar. */
export function isCulqiCardTokenId(value: string) {
  return value.trim().startsWith('tkn_') && isCulqiTokenId(value)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/**
 * Algunos webhooks de Culqi entregan `data` como texto JSON. Se acepta tanto
 * el objeto como la cadena para no perder notificaciones válidas.
 */
function parseCulqiData(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    try {
      return parseCulqiData(JSON.parse(trimmed))
    } catch {
      return null
    }
  }
  return asRecord(value)
}

/**
 * Culqi envía el recurso dentro de `data`. Según el evento puede ser el objeto
 * completo (`{ object: 'charge', id }`) o un envoltorio (`{ object: {...} }`);
 * los reembolsos siempre exponen `charge_id`.
 */
export function extractCulqiChargeId(type: string, data: unknown): string | null {
  const record = parseCulqiData(data)
  if (!record) return null

  const directCharge = readString(record.charge_id) || readString(record.chargeId)
  if (directCharge) return directCharge

  const nested = parseCulqiData(record.object)
  if (nested) {
    const nestedCharge = readString(nested.charge_id) || readString(nested.chargeId)
    if (nestedCharge) return nestedCharge
    if (readString(nested.object) === 'charge') {
      const nestedId = readString(nested.id)
      if (nestedId) return nestedId
    }
  }

  if (type.startsWith('charge.')) {
    const id = readString(record.id)
    if (id) return id
  }

  return null
}

function findFirstId(
  value: unknown,
  pattern: RegExp,
  depth = 0,
): string | null {
  if (depth > 4 || !value || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFirstId(item, pattern, depth + 1)
      if (found) return found
    }
    return null
  }

  const record = value as Record<string, unknown>
  for (const item of Object.values(record)) {
    if (typeof item === 'string' && pattern.test(item.trim())) return item.trim()
  }
  for (const item of Object.values(record)) {
    const found = findFirstId(item, pattern, depth + 1)
    if (found) return found
  }
  return null
}

/**
 * Las suscripciones incluyen el ID dentro de `data`, pero el formato cambia
 * entre eventos: a veces es la suscripción completa y a veces el cargo del
 * período. Se recogen ambos identificadores sin asumir una forma concreta.
 */
export function extractCulqiSubscriptionId(type: string, data: unknown): string | null {
  const record = parseCulqiData(data)
  if (!record) return null

  const direct = readString(record.subscription_id) || readString(record.subscriptionId)
  if (direct) return direct

  const nested = parseCulqiData(record.object)
  if (nested) {
    const nestedId = readString(nested.subscription_id) || readString(nested.subscriptionId)
    if (nestedId) return nestedId
  }

  const ownId = readString(record.id)
  if (ownId && isCulqiSubscriptionId(ownId)) return ownId

  return findFirstId(record, SUBSCRIPTION_ID_PATTERN)
}

export function extractCulqiRecurringIds(type: string, data: unknown) {
  const record = parseCulqiData(data)
  const chargeId = extractCulqiChargeId(type, data)
    ?? (record ? findFirstId(record, CHARGE_ID_PATTERN) : null)
  const subscriptionId = extractCulqiSubscriptionId(type, data)
  const customerId = record ? findFirstId(record, CUSTOMER_ID_PATTERN) : null
  return { chargeId, subscriptionId, customerId }
}

export type CulqiCharge = {
  id: string
  amountCents: number
  refundedCents: number
  currency: string
  paid: boolean
  disputed: boolean
  outcomeType: string
  outcomeCode: string
  declineCode: string
  description: string | null
  payerEmail: string | null
  paymentMethod: string | null
  metadata: Record<string, unknown>
}

function readString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function readInteger(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0
}

function readMetadata(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export function normalizeCulqiCharge(value: unknown): CulqiCharge | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = readString(record.id)
  if (!id) return null

  const source = record.source && typeof record.source === 'object'
    ? record.source as Record<string, unknown>
    : {}
  const iin = source.iin && typeof source.iin === 'object'
    ? source.iin as Record<string, unknown>
    : {}
  const outcome = record.outcome && typeof record.outcome === 'object'
    ? record.outcome as Record<string, unknown>
    : {}
  const sourceId = readString(source.id)
  const paymentMethod = sourceId.startsWith('ype_')
    ? 'yape'
    : readString(source.type) || readString(iin.card_brand) || null

  return {
    id,
    amountCents: readInteger(record.amount),
    refundedCents: Math.max(0, readInteger(record.amount_refunded)),
    currency: readString(record.currency_code).toUpperCase(),
    paid: record.paid === true,
    disputed: record.dispute === true,
    outcomeType: readString(outcome.type),
    outcomeCode: readString(outcome.code),
    declineCode: readString(outcome.decline_code),
    description: readString(record.description) || null,
    payerEmail: readString(record.email) || null,
    paymentMethod,
    metadata: readMetadata(record.metadata),
  }
}

/**
 * Un cargo de Culqi es síncrono: o se cobró o se rechazó. Un reembolso total o
 * una disputa se tratan como devolución para mover la suscripción a `past_due`.
 */
export function mapCulqiChargeOutcome(charge: CulqiCharge): PaymentOutcome {
  if (charge.amountCents > 0 && charge.refundedCents >= charge.amountCents) return 'refunded'
  if (charge.disputed) return 'refunded'
  if (charge.paid) return 'paid'
  if (/pending|processing|in_process|review/i.test(charge.outcomeType)) return 'pending'
  return 'failed'
}

function invoiceReferenceFromMetadata(metadata: Record<string, unknown>) {
  const candidate = metadata.invoice_id ?? metadata.invoiceId
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null
}

export function toProviderPayment(charge: CulqiCharge): ProviderPayment {
  const outcome = mapCulqiChargeOutcome(charge)
  const status = outcome === 'paid'
    ? 'paid'
    : outcome === 'refunded'
      ? 'refunded'
      : outcome === 'pending'
        ? 'pending'
        : 'failed'
  return {
    id: charge.id,
    status,
    statusDetail: charge.outcomeCode || charge.declineCode || charge.outcomeType,
    externalReference: invoiceReferenceFromMetadata(charge.metadata),
    amount: charge.amountCents / 100,
    currency: charge.currency,
    paymentMethod: charge.paymentMethod,
    payerEmail: charge.payerEmail,
  }
}

/** Registra el detalle en servidor y devuelve un mensaje seguro para el usuario. */
async function parseError(response: Response) {
  const text = await response.text().catch(() => '')
  console.error(JSON.stringify({
    level: 'error',
    event: 'payments.culqi_api_error',
    status: response.status,
    detail: text.slice(0, 300).replace(/[^\p{L}\p{N} .,_:-]/gu, ''),
  }))
  if (response.status === 400 || response.status === 422) {
    return 'Culqi rechazó los datos del pago. Revisa la información e inténtalo de nuevo.'
  }
  if (response.status === 401 || response.status === 403) {
    return 'La integración con Culqi no está autorizada. Contacta a soporte.'
  }
  if (response.status === 404) return 'No encontramos el recurso solicitado en Culqi.'
  if (response.status === 429) return 'Culqi recibió demasiadas solicitudes. Inténtalo en unos minutos.'
  if (response.status >= 500) return 'Culqi no está disponible en este momento. Inténtalo más tarde.'
  return `Culqi devolvió un error (HTTP ${response.status}).`
}

export type CreateCulqiChargeInput = {
  invoiceId: string
  reference: string
  planName: string
  gymName: string
  amount: number
  currency: string
  email: string
  sourceId: string
  firstName?: string | null
  lastName?: string | null
  phoneNumber?: string | null
}

export async function createCulqiCharge(input: CreateCulqiChargeInput): Promise<CulqiCharge> {
  const secretKey = envValue('CULQI_SECRET_KEY')
  if (!secretKey) {
    throw new Error('El pago con Culqi todavía no está configurado.')
  }
  if (!isCulqiTokenId(input.sourceId)) {
    throw new Error('El token de pago no es válido. Vuelve a intentarlo.')
  }
  // Impide mezclar tokens de prueba con la llave de producción y viceversa.
  const expectedMode = secretKey.startsWith('sk_test_')
    ? '_test_'
    : secretKey.startsWith('sk_live_')
      ? '_live_'
      : null
  if (expectedMode && !input.sourceId.includes(expectedMode)) {
    throw new Error('El token de pago no corresponde a este entorno. Cierra el checkout y vuelve a intentarlo.')
  }

  const amountCents = Math.round(Number(input.amount) * 100)
  if (!Number.isFinite(amountCents)
    || amountCents < CULQI_MIN_AMOUNT_CENTS
    || amountCents > CULQI_MAX_AMOUNT_CENTS) {
    throw new Error('El monto de la factura no es válido para Culqi.')
  }

  const currency = input.currency.trim().toUpperCase()
  if (currency !== 'PEN' && currency !== 'USD') {
    throw new Error('Culqi sólo admite pagos en soles o dólares.')
  }

  const description = `Pulso · Plan ${input.planName} · ${input.reference}`.slice(0, 100)
  const body: Record<string, unknown> = {
    amount: amountCents,
    currency_code: currency,
    email: input.email,
    source_id: input.sourceId,
    description,
    metadata: {
      invoice_id: input.invoiceId,
      invoice_reference: input.reference,
      gym_name: input.gymName,
      product: 'pulso-saas',
    },
  }

  const antifraud: Record<string, unknown> = { country_code: 'PE' }
  if (input.firstName) antifraud.first_name = input.firstName
  if (input.lastName) antifraud.last_name = input.lastName
  if (input.phoneNumber) antifraud.phone_number = input.phoneNumber
  if (Object.keys(antifraud).length > 1) body.antifraud_details = antifraud

  const response = await fetch(`${CULQI_API}/v2/charges`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
      'x-culqi-product': 'online',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })

  if (!response.ok) {
    throw new Error(`Culqi rechazó el cobro: ${await parseError(response)}`)
  }

  const charge = normalizeCulqiCharge(await response.json())
  if (!charge) throw new Error('Culqi devolvió un cargo con formato inesperado.')
  return charge
}

export async function fetchCulqiCharge(chargeId: string): Promise<CulqiCharge> {
  const secretKey = envValue('CULQI_SECRET_KEY')
  if (!secretKey) {
    throw new Error('Falta CULQI_SECRET_KEY para consultar el cargo.')
  }
  if (!isCulqiChargeId(chargeId)) {
    throw new Error('Identificador de cargo inválido.')
  }

  const response = await fetch(`${CULQI_API}/v2/charges/${encodeURIComponent(chargeId)}`, {
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'x-culqi-product': 'online',
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })

  if (!response.ok) {
    throw new Error(`Culqi no devolvió el cargo ${chargeId}: ${await parseError(response)}`)
  }

  const charge = normalizeCulqiCharge(await response.json())
  if (!charge) throw new Error('Culqi devolvió un cargo con formato inesperado.')
  return charge
}

function safeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left, 'utf8')
  const rightBuffer = Buffer.from(right, 'utf8')
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
}

/**
 * Culqi permite configurar Basic Auth en el webhook. Si el gimnasio no cargó
 * credenciales, la ruta sigue protegida por la reconsulta del cargo a la API.
 */
export function verifyCulqiWebhookAuth(input: {
  header: string | null
  user: string
  password: string
}) {
  if (!input.header || !input.user || !input.password) return false
  const match = /^Basic\s+(.+)$/i.exec(input.header.trim())
  if (!match) return false

  let decoded = ''
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8')
  } catch {
    return false
  }
  const separator = decoded.indexOf(':')
  if (separator < 0) return false
  const user = decoded.slice(0, separator)
  const password = decoded.slice(separator + 1)
  return safeEqual(user, input.user) && safeEqual(password, input.password)
}

/* --------------------------------------------------------------------------
 * Suscripciones recurrentes (cobro automático con tarjeta)
 *
 * Culqi cobra por su cuenta en la fecha del plan. El servidor sólo crea el
 * cliente, guarda la tarjeta tokens→tarjeta, asocia un plan mensual y
 * reconcilia los cargos que llegan por webhook contra la factura pendiente.
 * ------------------------------------------------------------------------ */

export type CulqiSubscriptionStatus =
  | 'created'
  | 'trialing'
  | 'active'
  | 'canceled'
  | 'queued'
  | 'finished'
  | 'unknown'

export function mapCulqiSubscriptionStatus(statusCode: number): CulqiSubscriptionStatus {
  if (statusCode === 1) return 'created'
  if (statusCode === 2) return 'trialing'
  if (statusCode === 3) return 'active'
  if (statusCode === 4) return 'canceled'
  if (statusCode === 5) return 'queued'
  if (statusCode === 6) return 'finished'
  return 'unknown'
}

export function culqiSubscriptionStatusLabel(status: string | null | undefined) {
  if (status === 'created') return 'Creada'
  if (status === 'trialing') return 'En prueba'
  if (status === 'active') return 'Activa'
  if (status === 'canceled') return 'Cancelada'
  if (status === 'queued') return 'En cola'
  if (status === 'finished') return 'Finalizada'
  return 'Sin estado'
}

export type CulqiSubscriptionCharge = {
  id: string | null
  paid: boolean
  failed: boolean
  amountCents: number
  currency: string
  chargedAt: Date | null
}

export type CulqiSubscription = {
  id: string
  statusCode: number
  status: CulqiSubscriptionStatus
  customerId: string | null
  planId: string | null
  cardId: string | null
  cardBrand: string | null
  cardLast4: string | null
  amountCents: number
  currency: string
  nextBillingDate: Date | null
  trialEndsAt: Date | null
  lastCharge: CulqiSubscriptionCharge | null
  metadata: Record<string, unknown>
}

function readDate(value: unknown): Date | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  // Culqi usa segundos en algunos objetos y milisegundos en otros.
  const millis = parsed > 10_000_000_000 ? parsed : parsed * 1000
  const date = new Date(millis)
  return Number.isNaN(date.getTime()) ? null : date
}

function readLastFour(...candidates: unknown[]) {
  for (const candidate of candidates) {
    const value = readString(candidate)
    if (!value) continue
    const digits = value.replace(/\D/g, '')
    if (digits.length >= 4) return digits.slice(-4)
    if (/^\d{4}$/.test(value)) return value
  }
  return null
}

function readBrand(...candidates: unknown[]) {
  for (const candidate of candidates) {
    const value = readString(candidate)
    if (value) return value
  }
  return null
}

export function normalizeCulqiCard(value: unknown): {
  id: string
  customerId: string | null
  brand: string | null
  last4: string | null
  active: boolean
} | null {
  const record = asRecord(value)
  if (!record) return null
  const id = readString(record.id)
  if (!id) return null

  const source = asRecord(record.source) ?? {}
  const iin = asRecord(source.iin) ?? {}
  return {
    id,
    customerId: readString(record.customer_id) || readString(record.customerId) || null,
    brand: readBrand(iin.card_brand, source.card_brand, record.brand, record.card_brand),
    last4: readLastFour(source.last_four, record.last_four, source.card_number, record.card_number),
    active: record.active !== false,
  }
}

export function normalizeCulqiSubscription(value: unknown): CulqiSubscription | null {
  const record = asRecord(value)
  if (!record) return null
  const id = readString(record.id)
  if (!id) return null

  const plan = asRecord(record.plan) ?? {}
  const customer = asRecord(record.customer) ?? {}
  const card = asRecord(record.active_card) ?? {}
  const periodsValue = record.periods
  const periods = Array.isArray(periodsValue)
    ? periodsValue
    : periodsValue ? [periodsValue] : []

  let lastCharge: CulqiSubscriptionCharge | null = null
  let lastChargeTimestamp = -1
  let lastChargeCardId: string | null = null
  let lastChargeCardBrand: string | null = null
  let lastChargeCardLast4: string | null = null
  for (const periodValue of periods) {
    const period = asRecord(periodValue)
    if (!period) continue
    const chargesValue = period.charges
    const charges = Array.isArray(chargesValue)
      ? chargesValue
      : chargesValue ? [chargesValue] : []
    for (const chargeValue of charges) {
      const chargeRecord = asRecord(chargeValue)
      if (!chargeRecord) continue
      const chargedAt = readDate(chargeRecord.charge_day ?? chargeRecord.creation_date ?? chargeRecord.created_at)
      const timestamp = chargedAt?.getTime() ?? 0
      if (timestamp < lastChargeTimestamp) continue
      const chargerStatus = chargeRecord.charger_status === undefined || chargeRecord.charger_status === null
        ? null
        : readInteger(chargeRecord.charger_status)
      const chargeStatus = readString(chargeRecord.status).toLowerCase()
      const paid = chargeRecord.paid === true
        || chargerStatus === 1
        || chargeStatus === 'paid'
      const failed = chargeRecord.paid === false
        || chargerStatus === 0
        || chargeStatus === 'failed'
        || readString(chargeRecord.error).length > 0
      lastChargeTimestamp = timestamp
      lastChargeCardId = readString(chargeRecord.card_id) || null
      lastChargeCardBrand = readBrand(chargeRecord.card_brand)
      lastChargeCardLast4 = readLastFour(chargeRecord.card_number, chargeRecord.last_four)
      lastCharge = {
        id: readString(chargeRecord.charge_id) || readString(chargeRecord.id) || null,
        paid,
        failed,
        amountCents: readInteger(chargeRecord.amount),
        currency: readString(chargeRecord.currency).toUpperCase(),
        chargedAt,
      }
    }
  }

  const statusCode = readInteger(record.status)
  return {
    id,
    statusCode,
    status: mapCulqiSubscriptionStatus(statusCode),
    customerId: readString(record.customer_id)
      || readString(customer.id)
      || null,
    planId: readString(plan.plan_id)
      || readString(plan.id)
      || readString(record.plan_id)
      || null,
    cardId: readString(record.active_card)
      || readString(card.id)
      || lastChargeCardId,
    cardBrand: lastChargeCardBrand
      || readBrand(card.iin ? (asRecord(card.iin) ?? {}).card_brand : undefined, card.card_brand, card.brand),
    cardLast4: lastChargeCardLast4
      || readLastFour(card.last_four, card.card_number, card.last4),
    amountCents: readInteger(plan.amount) || readInteger(record.amount),
    currency: (readString(plan.currency) || readString(plan.currency_code) || readString(record.currency)).toUpperCase(),
    nextBillingDate: readDate(record.next_billing_date ?? record.next_charge_at ?? record.next_billing_at),
    trialEndsAt: readDate(record.trial_end),
    lastCharge,
    metadata: readMetadata(record.metadata ?? plan.metadata),
  }
}

function expectedCulqiMode() {
  const secretKey = envValue('CULQI_SECRET_KEY')
  if (secretKey.startsWith('sk_test_')) return '_test_'
  if (secretKey.startsWith('sk_live_')) return '_live_'
  return null
}

function assertCulqiEnvironment(identifier: string) {
  const expected = expectedCulqiMode()
  if (expected && !identifier.includes(expected)) {
    throw new Error('La tarjeta o el token no corresponden a este entorno. Vuelve a intentarlo.')
  }
}

/**
 * Cliente HTTP único para las APIs de recurrencia. La llave secreta nunca sale
 * del servidor y siempre se envía el header de producto que exige Culqi.
 */
async function culqiRequest(path: string, init: RequestInit = {}) {
  const secretKey = envValue('CULQI_SECRET_KEY')
  if (!secretKey) {
    throw new Error('El cobro automático con Culqi todavía no está configurado.')
  }

  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${secretKey}`)
  headers.set('x-culqi-product', 'online')
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  const response = await fetch(`${CULQI_API}${path}`, {
    ...init,
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })

  if (!response.ok) throw new Error(await parseError(response))
  if (response.status === 204) return null

  const text = await response.text().catch(() => '')
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new Error('Culqi devolvió una respuesta inesperada.')
  }
}

/** Culqi sólo acepta letras y espacios en el nombre del titular. */
export function sanitizeCulqiHolderName(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50)
}

export function sanitizeCulqiPhone(value: string) {
  return value.replace(/\D/g, '').slice(0, 15)
}

export type CreateCulqiCustomerInput = {
  firstName: string
  lastName: string
  email: string
  address: string
  city: string
  phone: string
}

/** Crea el cliente que Culqi asocia a la tarjeta y a la suscripción. */
export async function createCulqiCustomer(input: CreateCulqiCustomerInput) {
  const firstName = sanitizeCulqiHolderName(input.firstName)
  const lastName = sanitizeCulqiHolderName(input.lastName) || 'Titular'
  const email = input.email.trim().toLowerCase()
  const address = input.address.trim().slice(0, 100)
  const city = input.city.trim().slice(0, 30)
  const phone = sanitizeCulqiPhone(input.phone)

  if (firstName.length < 2) throw new Error('Ingresa un nombre de titular válido (al menos 2 letras).')
  if (email.length < 5 || email.length > 50) throw new Error('El correo del titular no es válido para Culqi.')
  if (address.length < 5) throw new Error('Ingresa la dirección del gimnasio (mínimo 5 caracteres).')
  if (city.length < 2) throw new Error('Ingresa la ciudad del gimnasio.')
  if (phone.length < 5 || phone.length > 15) throw new Error('Ingresa un teléfono de contacto válido (5 a 15 dígitos).')

  const data = await culqiRequest('/v2/customers', {
    method: 'POST',
    body: JSON.stringify({
      first_name: firstName,
      last_name: lastName,
      email,
      address,
      address_city: city,
      country_code: 'PE',
      phone_number: phone,
      metadata: { product: 'pulso-saas' },
    }),
  })

  const id = readString(asRecord(data)?.id)
  if (!id || !isCulqiCustomerId(id)) {
    throw new Error('Culqi no devolvió el cliente creado. Inténtalo de nuevo.')
  }
  return { id }
}

export type CreateCulqiCardInput = {
  customerId: string
  tokenId: string
  /** Evita el cargo de validación de S/ 3; el cobro real lo hace la suscripción. */
  validate?: boolean
}

/**
 * Convierte el token de un solo uso en una tarjeta guardada del cliente. El
 * token se consume aquí: no se guarda ni se reutiliza.
 */
export async function createCulqiCard(input: CreateCulqiCardInput) {
  const customerId = input.customerId.trim()
  const tokenId = input.tokenId.trim()
  if (!isCulqiCustomerId(customerId)) throw new Error('El cliente de Culqi no es válido.')
  if (!isCulqiTokenId(tokenId)) throw new Error('El token de la tarjeta no es válido. Vuelve a intentarlo.')
  assertCulqiEnvironment(tokenId)

  const data = await culqiRequest('/v2/cards', {
    method: 'POST',
    body: JSON.stringify({
      customer_id: customerId,
      token_id: tokenId,
      validate: input.validate === true,
    }),
  })

  const record = asRecord(data)
  if (readString(record?.action_code).toUpperCase() === 'REVIEW') {
    throw new Error('El banco pidió una verificación adicional para esta tarjeta. Prueba con otra tarjeta o contacta a tu banco.')
  }

  const card = normalizeCulqiCard(record)
  if (!card || !isCulqiCardId(card.id)) {
    throw new Error('Culqi no pudo guardar la tarjeta. Revisa los datos e inténtalo de nuevo.')
  }
  return card
}

/** Identificador estable del plan en Culqi para reutilizarlo entre gimnasios. */
export function culqiPlanShortName(planId: string, amountCents: number) {
  return `pulso-${planId}-${Math.trunc(amountCents)}`.slice(0, 50)
}

export type EnsureCulqiRecurringPlanInput = {
  planId: string
  planName: string
  amountCents: number
  currency: string
}

async function findCulqiRecurringPlan(input: {
  shortName: string
  planId: string
  amountCents: number
  currency: string
}) {
  const data = await culqiRequest('/v2/recurrent/plans?limit=100')
  const record = asRecord(data)
  const raw = record?.data ?? data
  const items = Array.isArray(raw) ? raw : raw ? [raw] : []

  for (const item of items) {
    const plan = asRecord(item)
    if (!plan) continue
    const metadata = readMetadata(plan.metadata)
    const amount = readInteger(plan.amount)
    const currency = (readString(plan.currency) || readString(plan.currency_code)).toUpperCase()
    const sameLocalPlan = readString(metadata.local_plan_id) === input.planId
      && amount === input.amountCents
      && currency === input.currency
    const matches = readString(plan.short_name) === input.shortName
      || readString(metadata.short_name) === input.shortName
      || sameLocalPlan
    if (!matches || readInteger(plan.status) === 2) continue
    const id = readString(plan.id) || readString(plan.plan_id)
    if (id && isCulqiPlanId(id)) return id
  }
  return null
}

/**
 * Reutiliza el plan mensual del monto y, si no existe, lo crea sin cargo
 * inicial: la suscripción empieza a cobrar en el siguiente ciclo y el primer
 * período se paga con el checkout único.
 */
export async function ensureCulqiRecurringPlan(input: EnsureCulqiRecurringPlanInput) {
  const amountCents = Math.trunc(input.amountCents)
  const currency = input.currency.trim().toUpperCase()
  if (!Number.isFinite(amountCents) || amountCents < CULQI_MIN_AMOUNT_CENTS || amountCents > CULQI_MAX_AMOUNT_CENTS) {
    throw new Error('El monto del plan no es válido para Culqi.')
  }
  if (currency !== 'PEN' && currency !== 'USD') {
    throw new Error('Culqi sólo admite suscripciones en soles o dólares.')
  }

  const shortName = culqiPlanShortName(input.planId, amountCents)
  const existing = await findCulqiRecurringPlan({
    shortName,
    planId: input.planId,
    amountCents,
    currency,
  })
  if (existing) return existing

  const data = await culqiRequest('/v2/recurrent/plans/create', {
    method: 'POST',
    body: JSON.stringify({
      name: `Pulso ${input.planName} mensual`.slice(0, 50),
      short_name: shortName,
      description: `Suscripción mensual al plan ${input.planName} de Pulso`.slice(0, 200),
      amount: amountCents,
      currency,
      interval_unit_time: 3,
      interval_count: 0,
      initial_cycles: {
        count: 0,
        has_initial_charge: false,
        amount: 0,
        interval_unit_time: 3,
      },
      metadata: {
        product: 'pulso-saas',
        local_plan_id: input.planId,
        short_name: shortName,
        amount_cents: amountCents,
      },
    }),
  })

  const id = readString(asRecord(data)?.id)
  if (!id || !isCulqiPlanId(id)) {
    throw new Error('Culqi no devolvió el plan recurrente. Inténtalo de nuevo.')
  }
  return id
}

export type CreateCulqiSubscriptionInput = {
  cardId: string
  planId: string
  gymId: string
  localPlanId: string
  localSubscriptionId: string
}

/**
 * Asocia la tarjeta guardada al plan mensual. `tyc` lo confirma el
 * administrador en la interfaz; el servidor no lo inventa.
 */
export async function createCulqiSubscription(input: CreateCulqiSubscriptionInput) {
  if (!isCulqiCardId(input.cardId)) throw new Error('La tarjeta guardada no es válida.')
  if (!isCulqiPlanId(input.planId)) throw new Error('El plan recurrente no es válido.')

  const data = await culqiRequest('/v2/recurrent/subscriptions/create', {
    method: 'POST',
    body: JSON.stringify({
      card_id: input.cardId,
      plan_id: input.planId,
      tyc: true,
      metadata: {
        product: 'pulso-saas',
        gym_id: input.gymId,
        local_plan_id: input.localPlanId,
        local_subscription_id: input.localSubscriptionId,
      },
    }),
  })

  const record = asRecord(data)
  const id = readString(record?.id)
  if (!id || !isCulqiSubscriptionId(id)) {
    throw new Error('Culqi no devolvió la suscripción recurrente. Inténtalo de nuevo.')
  }

  const created = normalizeCulqiSubscription(record)
  if (!created) throw new Error('Culqi devolvió una suscripción con formato inesperado.')

  // La creación puede ser asíncrona: si el detalle todavía no está listo se
  // conserva la respuesta mínima y el webhook completará la información.
  try {
    return await fetchCulqiSubscription(id)
  } catch {
    return created
  }
}

export async function fetchCulqiSubscription(subscriptionId: string) {
  const id = subscriptionId.trim()
  if (!isCulqiSubscriptionId(id)) throw new Error('Identificador de suscripción inválido.')

  const data = await culqiRequest(`/v2/recurrent/subscriptions/${encodeURIComponent(id)}`)
  const subscription = normalizeCulqiSubscription(data)
  if (!subscription) throw new Error('Culqi devolvió una suscripción con formato inesperado.')
  return subscription
}

/** Cancela los cargos futuros. Una cancelación ya aplicada no es un error. */
export async function cancelCulqiSubscription(subscriptionId: string) {
  const id = subscriptionId.trim()
  if (!isCulqiSubscriptionId(id)) throw new Error('Identificador de suscripción inválido.')

  try {
    await culqiRequest(`/v2/recurrent/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } catch (error) {
    // Sólo se acepta el error si Culqi confirma que la suscripción ya terminó.
    // Si la consulta también falla, se propaga para no desactivar el cobro
    // local mientras la suscripción podría seguir activa.
    let current: CulqiSubscription
    try {
      current = await fetchCulqiSubscription(id)
    } catch {
      throw error
    }
    if (current.status === 'canceled' || current.status === 'finished') return
    throw error
  }
}


