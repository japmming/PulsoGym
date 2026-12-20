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
  let body: NotificationBody | null = null
  try {
    body = await request.json() as NotificationBody
  } catch {
    body = null
  }

  const queryDataId = url.searchParams.get('data.id') ?? url.searchParams.get('id')
  const bodyDataId = body?.data?.id != null ? String(body.data.id) : null
  const dataId = queryDataId ?? bodyDataId
  const type = (url.searchParams.get('type') ?? body?.type ?? body?.topic ?? 'payment').trim().toLowerCase()

  if (!dataId) {
    return NextResponse.json({ error: 'missing_data_id' }, { status: 400 })
  }

  const validSignature = verifyMercadoPagoSignature({
    signature: request.headers.get('x-signature'),
    requestId: request.headers.get('x-request-id'),
    dataId,
    secret,
  })
  if (!validSignature) {
    console.error(JSON.stringify({ level: 'warn', event: 'billing.webhook_invalid_signature', dataId }))
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 })
  }

  try {
    let eventId = paymentEventId(type, body?.id != null ? String(body.id) : dataId, body?.action)
    let payment: ProviderPayment | null = null
    let outcome: PaymentOutcome | null = null

    if (type === 'payment') {
      payment = await fetchMercadoPagoPayment(dataId)
      outcome = mapMercadoPagoStatus(payment.status)
      eventId = paymentEventId(type, payment.id, outcome)
    }

    const result = await recordProviderEvent({
      provider: MERCADOPAGO_PROVIDER,
      eventId,
      eventType: type,
      payload: {
        notification: body ?? { type, data: { id: dataId } },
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
        outcome: result.outcome,
        gymId: result.gymId,
        invoiceId: result.invoiceId,
      }))
    } else if (result.status === 'unmatched') {
      console.warn(JSON.stringify({
        level: 'warn',
        event: 'billing.webhook_unmatched',
        eventId,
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
      message: error instanceof Error ? error.message : String(error),
    }))
    return NextResponse.json({ error: 'processing_failed' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405 })
}
