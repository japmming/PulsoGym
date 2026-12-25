/**
 * Integración con Mercado Pago Checkout Pro.
 *
 * Sólo se usan las APIs REST oficiales, sin SDK adicional. El gimnasio paga en
 * el checkout alojado de Mercado Pago; Pulso nunca recibe datos de tarjeta.
 * El webhook se valida con la firma HMAC y el pago se consulta directamente a
 * la API antes de activar una factura.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export const MERCADOPAGO_PROVIDER = 'mercadopago'
export const MERCADOPAGO_API = 'https://api.mercadopago.com'

export type PaymentOutcome = 'paid' | 'pending' | 'failed' | 'refunded'

export type ProviderPayment = {
  id: string
  status: string
  statusDetail: string
  externalReference: string | null
  amount: number
  currency: string
  paymentMethod: string | null
  payerEmail: string | null
}

export type CheckoutPreference = {
  preferenceId: string
  checkoutUrl: string
}

function envValue(name: string) {
  return process.env[name]?.trim() ?? ''
}

export function mercadoPagoConfigured() {
  return Boolean(envValue('MERCADOPAGO_ACCESS_TOKEN') && envValue('MERCADOPAGO_WEBHOOK_SECRET'))
}

/** URL pública a la que Mercado Pago devuelve al socio y envía los webhooks. */
export function appBaseUrl() {
  const explicit = envValue('APP_URL') || envValue('BETTER_AUTH_URL')
  if (explicit) return explicit.replace(/\/+$/, '')
  const production = envValue('VERCEL_PROJECT_PRODUCTION_URL')
  if (production) return `https://${production.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
  const preview = envValue('VERCEL_URL')
  if (preview) return `https://${preview.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
  return 'http://localhost:3000'
}

export function parseSignatureHeader(header: string | null) {
  if (!header) return null
  const parts = new Map<string, string>()
  for (const chunk of header.split(',')) {
    const separator = chunk.indexOf('=')
    if (separator <= 0) continue
    const key = chunk.slice(0, separator).trim()
    const value = chunk.slice(separator + 1).trim()
    if (key && value) parts.set(key, value)
  }
  const ts = parts.get('ts')
  const v1 = parts.get('v1')
  if (!ts || !v1) return null
  return { ts, v1 }
}

/**
 * Verifica `x-signature` con el manifiesto oficial de Mercado Pago:
 * `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`.
 * La tolerancia temporal evita aceptar notificaciones viejas reutilizadas.
 */
export function verifyMercadoPagoSignature(input: {
  signature: string | null
  requestId: string | null
  dataId: string | null
  secret: string
  now?: number
  toleranceSeconds?: number
}) {
  const parsed = parseSignatureHeader(input.signature)
  if (!parsed || !input.dataId || !input.secret) return false

  const timestamp = Number(parsed.ts)
  if (!Number.isFinite(timestamp)) return false
  const tolerance = input.toleranceSeconds ?? 600
  const nowSeconds = (input.now ?? Date.now()) / 1000
  if (Math.abs(nowSeconds - timestamp) > tolerance) return false

  const manifest = `id:${input.dataId.trim().toLowerCase()};request-id:${input.requestId ?? ''};ts:${parsed.ts};`
  const expected = createHmac('sha256', input.secret).update(manifest).digest('hex')

  try {
    const expectedBuffer = Buffer.from(expected, 'hex')
    const receivedBuffer = Buffer.from(parsed.v1, 'hex')
    return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer)
  } catch {
    return false
  }
}

export function mapMercadoPagoStatus(status: string | null | undefined): PaymentOutcome {
  const normalized = (status ?? '').trim().toLowerCase()
  if (normalized === 'approved') return 'paid'
  if (normalized === 'refunded' || normalized === 'charged_back') return 'refunded'
  if (normalized === 'rejected' || normalized === 'cancelled' || normalized === 'failed') return 'failed'
  return 'pending'
}

/** La misma notificación puede repetirse; el detalle evita perder cambios de estado. */
export function paymentEventId(type: string, resourceId: string, detail?: string | null) {
  const cleanType = type.trim().toLowerCase() || 'event'
  const cleanId = resourceId.trim()
  const suffix = detail ? `:${detail.trim().toLowerCase()}` : ''
  return `${cleanType}:${cleanId}${suffix}`
}

export function normalizeMercadoPagoPayment(value: unknown): ProviderPayment | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = typeof record.id === 'number' ? String(record.id) : typeof record.id === 'string' ? record.id : ''
  if (!id) return null

  const amount = Number(record.transaction_amount)
  const currency = typeof record.currency_id === 'string' ? record.currency_id : ''
  return {
    id,
    status: typeof record.status === 'string' ? record.status : 'pending',
    statusDetail: typeof record.status_detail === 'string' ? record.status_detail : '',
    externalReference: typeof record.external_reference === 'string' ? record.external_reference : null,
    amount: Number.isFinite(amount) ? amount : 0,
    currency,
    paymentMethod: typeof record.payment_method_id === 'string' ? record.payment_method_id : null,
    payerEmail: typeof (record.payer as Record<string, unknown> | undefined)?.email === 'string'
      ? String((record.payer as Record<string, unknown>).email)
      : null,
  }
}

/** Registra el detalle en servidor y devuelve un mensaje seguro para el usuario. */
async function parseError(response: Response) {
  const text = await response.text().catch(() => '')
  console.error(JSON.stringify({
    level: 'error',
    event: 'payments.mercadopago_api_error',
    status: response.status,
    detail: text.slice(0, 300).replace(/[^\p{L}\p{N} .,_:-]/gu, ''),
  }))
  if (response.status === 400 || response.status === 422) {
    return 'Mercado Pago rechazó los datos del pago. Revisa la información e inténtalo de nuevo.'
  }
  if (response.status === 401 || response.status === 403) {
    return 'La integración con Mercado Pago no está autorizada. Contacta a soporte.'
  }
  if (response.status === 404) return 'No encontramos el recurso solicitado en Mercado Pago.'
  if (response.status === 429) return 'Mercado Pago recibió demasiadas solicitudes. Inténtalo en unos minutos.'
  if (response.status >= 500) return 'Mercado Pago no está disponible en este momento. Inténtalo más tarde.'
  return `Mercado Pago devolvió un error (HTTP ${response.status}).`
}

export async function createMercadoPagoPreference(input: {
  invoiceId: string
  reference: string
  planName: string
  amount: number
  currency: string
  gymName: string
  payerEmail?: string | null
  baseUrl?: string
}): Promise<CheckoutPreference> {
  const accessToken = envValue('MERCADOPAGO_ACCESS_TOKEN')
  if (!accessToken) {
    throw new Error('El pago en línea todavía no está configurado. Usa la confirmación manual o contacta a soporte.')
  }

  const baseUrl = (input.baseUrl ?? appBaseUrl()).replace(/\/+$/, '')
  const body = {
    items: [{
      id: input.invoiceId,
      title: `Pulso · Plan ${input.planName}`,
      description: `Suscripción ${input.planName} para ${input.gymName}`,
      quantity: 1,
      currency_id: input.currency,
      unit_price: Number(input.amount),
    }],
    external_reference: input.invoiceId,
    ...(input.payerEmail ? { payer: { email: input.payerEmail } } : {}),
    back_urls: {
      success: `${baseUrl}/suscripcion?pago=exitoso`,
      pending: `${baseUrl}/suscripcion?pago=pendiente`,
      failure: `${baseUrl}/suscripcion?pago=fallido`,
    },
    auto_return: 'approved',
    notification_url: `${baseUrl}/api/webhooks/mercadopago`,
    statement_descriptor: 'PULSO',
    metadata: {
      invoice_id: input.invoiceId,
      invoice_reference: input.reference,
      gym_name: input.gymName,
    },
  }

  const response = await fetch(`${MERCADOPAGO_API}/checkout/preferences`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': input.invoiceId,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })

  if (!response.ok) {
    throw new Error(`Mercado Pago rechazó la creación del pago: ${await parseError(response)}`)
  }

  const data = await response.json() as Record<string, unknown>
  const preferenceId = typeof data.id === 'string' ? data.id : ''
  const checkoutUrl = typeof data.init_point === 'string'
    ? data.init_point
    : typeof data.sandbox_init_point === 'string'
      ? data.sandbox_init_point
      : ''
  if (!preferenceId || !checkoutUrl) {
    throw new Error('Mercado Pago no devolvió una URL de pago válida.')
  }
  return { preferenceId, checkoutUrl }
}

export async function fetchMercadoPagoPayment(paymentId: string): Promise<ProviderPayment> {
  const accessToken = envValue('MERCADOPAGO_ACCESS_TOKEN')
  if (!accessToken) {
    throw new Error('Falta MERCADOPAGO_ACCESS_TOKEN para consultar el pago.')
  }
  if (!/^\d{1,32}$/.test(paymentId)) {
    throw new Error('Identificador de pago inválido.')
  }

  const response = await fetch(`${MERCADOPAGO_API}/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })

  if (!response.ok) {
    throw new Error(`Mercado Pago no devolvió el pago ${paymentId}: ${await parseError(response)}`)
  }

  const payment = normalizeMercadoPagoPayment(await response.json())
  if (!payment) throw new Error('Mercado Pago devolvió un pago con formato inesperado.')
  return payment
}
