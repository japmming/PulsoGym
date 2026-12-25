import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { recordProviderEvent } from '@/lib/billing-server'
import {
  MERCADOPAGO_PROVIDER,
  fetchMercadoPagoPayment,
  mapMercadoPagoStatus,
  paymentEventId,
  verifyMercadoPagoSignature,
  type PaymentOutcome,
  type ProviderPayment,
} from '@/lib/payments/mercadopago'
import { readLimitedJson, sanitizeNotification } from '@/lib/webhook-request'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type NotificationBody = {
  id?: string | number
  type?: string
  topic?: string
  action?: string
  data?: { id?: string | number }
}

/**
 * Webhook de Mercado Pago.
 *
 * Nunca confía en el cuerpo: valida la firma `x-signature`, consulta el pago a
 * la API oficial y recién entonces concilia la factura. Los reintentos son
 * idempotentes gracias a `saas_payment_events.event_id` y al estado de la factura.
 */
export async function POST(request: Request) {
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim()
  if (!secret) {
    console.error(JSON.stringify({ level: 'error', event: 'billing.webhook_not_configured' }))
    return NextResponse.json({ error: 'not_configured' }, { status: 503 })
  }

  const url = new URL(request.url)
  const requestId = request.headers.get('x-request-id') ?? null
  // Mercado Pago envía `data.id` en la query y firma ese valor. Autenticar antes
  // de leer el cuerpo evita parsear cargas arbitrarias de un remitente no válido.
  const dataId = url.searchParams.get('data.id') ?? url.searchParams.get('id')
  const type = (url.searchParams.get('type') ?? 'payment').trim().toLowerCase()

  if (!dataId) {
    return NextResponse.json({ error: 'missing_data_id' }, { status: 400 })
  }

  const validSignature = verifyMercadoPagoSignature({
    signature: request.headers.get('x-signature'),
    requestId,
    dataId,
    secret,
  })
  if (!validSignature) {
    console.error(JSON.stringify({ level: 'warn', event: 'billing.webhook_invalid_signature', dataId, requestId }))
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 })
  }

  const parsedBody = await readLimitedJson(request)
  if (!parsedBody.ok) {
    return NextResponse.json({ error: parsedBody.status === 413 ? 'payload_too_large' : 'invalid_json' }, { status: parsedBody.status })
  }
  const body = (parsedBody.value && typeof parsedBody.value === 'object' && !Array.isArray(parsedBody.value)
    ? parsedBody.value : null) as NotificationBody | null
  const eventType = (body?.type ?? body?.topic ?? type).trim().toLowerCase()

  try {
    let eventId = paymentEventId(eventType, body?.id != null ? String(body.id) : dataId, body?.action)
    let payment: ProviderPayment | null = null
    let outcome: PaymentOutcome | null = null

    if (eventType === 'payment') {
      payment = await fetchMercadoPagoPayment(dataId)
      outcome = mapMercadoPagoStatus(payment.status)
      eventId = paymentEventId(eventType, payment.id, outcome)
    }

    const result = await recordProviderEvent({
      provider: MERCADOPAGO_PROVIDER,
      eventId,
      eventType,
      payload: {
        notification: sanitizeNotification(body ?? { type: eventType, data: { id: dataId } }),
        payment: payment ? {
          id: payment.id,
          status: payment.status,
          statusDetail: payment.statusDetail,
          externalReference: payment.externalReference,
          amount: payment.amount,
          currency: payment.currency,
          paymentMethod: payment.paymentMethod,
        } : null,
      },
      payment,
      outcome,
    })

    if (result.status === 'processed') {
      revalidatePath('/suscripcion')
      revalidatePath('/resumen')
      console.info(JSON.stringify({
        level: 'info',
        event: 'billing.webhook_processed',
        eventId,
        requestId,
        outcome: result.outcome,
        gymId: result.gymId,
        invoiceId: result.invoiceId,
      }))
    } else if (result.status === 'unmatched') {
      console.warn(JSON.stringify({
        level: 'warn',
        event: 'billing.webhook_unmatched',
        eventId,
        requestId,
        outcome: result.outcome,
        gymId: result.gymId,
        invoiceId: result.invoiceId,
      }))
    }

    return NextResponse.json({ received: true, result: result.status, outcome: result.outcome ?? null })
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'billing.webhook_failed',
      dataId,
      requestId,
      message: error instanceof Error ? error.message : String(error),
    }))
    return NextResponse.json({ error: 'processing_failed' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405 })
}
