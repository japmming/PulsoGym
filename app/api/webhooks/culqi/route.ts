import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import {
  culqiSubscriptionState,
  findSubscriptionById,
  findSubscriptionByGymId,
  findSubscriptionByProviderId,
  reconcileRecurringCharge,
  recordProviderEvent,
  recordSubscriptionEvent,
  type CulqiSubscriptionStateInput,
} from '@/lib/billing-server'
import {
  CULQI_PROVIDER,
  culqiApiConfigured,
  culqiEventId,
  culqiSubscriptionEventId,
  culqiWebhookConfigured,
  extractCulqiChargeId,
  extractCulqiRecurringIds,
  fetchCulqiCharge,
  fetchCulqiSubscription,
  mapCulqiChargeOutcome,
  normalizeCulqiSubscription,
  toProviderPayment,
  verifyCulqiWebhookAuth,
  type CulqiSubscription,
} from '@/lib/payments/culqi'
import { readLimitedJson, sanitizeNotification } from '@/lib/webhook-request'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type CulqiEvent = {
  id?: string
  type?: string
  creation_date?: string | number
  data?: unknown
}

function readString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function metadataValue(source: Record<string, unknown> | undefined, key: string) {
  const value = source?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Encuentra la suscripción local. Se prioriza el ID de Culqi; si la creación
 * todavía no terminó de guardarse, se usan los metadatos que envió el servidor.
 */
async function resolveLocalSubscription(
  subscriptionId: string,
  snapshot: CulqiSubscription | null,
) {
  const byProvider = await findSubscriptionByProviderId(subscriptionId)
  if (byProvider) return byProvider

  const metadata = snapshot?.metadata ?? {}
  const gymId = metadataValue(metadata, 'gym_id')
  if (gymId) {
    const byGym = await findSubscriptionByGymId(gymId)
    if (byGym) return byGym
  }

  const localId = metadataValue(metadata, 'local_subscription_id')
  if (localId) {
    const byId = await findSubscriptionById(localId)
    if (byId) return byId
  }
  return null
}

function revalidateBilling() {
  revalidatePath('/suscripcion')
  revalidatePath('/resumen')
}

function log(level: 'info' | 'warn' | 'error', event: string, details: Record<string, unknown>, requestId: string | null = null) {
  const line = JSON.stringify({ level, event, requestId, ...details })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.info(line)
}

/**
 * Procesa los eventos de la suscripción recurrente. Culqi los envía de forma
 * asíncrona y sin firma HMAC, así que igual que con los cargos se reconsulta el
 * recurso oficial y se concilia de forma idempotente.
 */
async function handleSubscriptionEvent(type: string, body: CulqiEvent, requestId: string | null) {
  const ids = extractCulqiRecurringIds(type, body.data)
  const fallback = normalizeCulqiSubscription(body.data)
  const subscriptionId = ids.subscriptionId ?? fallback?.id ?? null
  if (!subscriptionId) {
    return NextResponse.json({ error: 'missing_subscription_id' }, { status: 400 })
  }

  let snapshot: CulqiSubscription | null = null
  try {
    snapshot = await fetchCulqiSubscription(subscriptionId)
  } catch (error) {
    // Sin recurso oficial no se actualiza estado local: se pide reintento.
    log('error', 'billing.culqi_subscription_fetch_failed', {
      type,
      subscriptionId,
      message: error instanceof Error ? error.message : String(error),
    }, requestId)
    return NextResponse.json({ error: 'subscription_unavailable' }, { status: 500 })
  }

  const local = await resolveLocalSubscription(subscriptionId, snapshot)
  if (!local) {
    log('warn', 'billing.culqi_subscription_unmatched', { type, subscriptionId }, requestId)
    return NextResponse.json({ received: true, ignored: true, reason: 'unknown_subscription' })
  }

  let state: CulqiSubscriptionStateInput = snapshot ? culqiSubscriptionState(snapshot) : {}
  if (type === 'subscription.cancel.succeeded') {
    state = {
      ...state,
      providerSubscriptionId: subscriptionId,
      autoRenewEnabled: false,
      providerSubscriptionStatus: 'canceled',
      providerCanceledAt: new Date(),
      providerNextChargeAt: null,
    }
  }

  const isChargeEvent = type === 'subscription.charge.succeeded' || type === 'subscription.charge.failed'
  if (isChargeEvent) {
    const chargeId = ids.chargeId ?? snapshot?.lastCharge?.id ?? null
    if (chargeId) {
      let charge = null
      try {
        charge = await fetchCulqiCharge(chargeId)
      } catch (error) {
        if (type === 'subscription.charge.succeeded') {
          // Sin la reconsulta no se puede confirmar el importe con seguridad.
          // Se responde 500 para que Culqi reintente la notificación.
          log('error', 'billing.culqi_subscription_charge_unavailable', {
            subscriptionId,
            chargeId,
            message: error instanceof Error ? error.message : String(error),
          }, requestId)
          return NextResponse.json({ error: 'charge_unavailable' }, { status: 500 })
        }
        log('warn', 'billing.culqi_subscription_charge_fetch_failed', {
          subscriptionId,
          chargeId,
          type,
        }, requestId)
      }

      if (charge) {
        const outcome = mapCulqiChargeOutcome(charge)
        const payment = toProviderPayment(charge)
        const result = await reconcileRecurringCharge({
          gymId: local.gymId,
          chargeId: charge.id,
          outcome,
          payment,
          payload: {
            notification: sanitizeNotification(body),
            charge: {
              id: charge.id,
              amountCents: charge.amountCents,
              refundedCents: charge.refundedCents,
              currency: charge.currency,
              paid: charge.paid,
              disputed: charge.disputed,
              outcomeType: charge.outcomeType,
              outcomeCode: charge.outcomeCode,
              declineCode: charge.declineCode,
            },
            subscriptionId,
          },
          subscriptionId,
          state,
        })
        revalidateBilling()
        log('info', 'billing.culqi_subscription_charge_processed', {
          type,
          subscriptionId,
          chargeId: charge.id,
          outcome: result.outcome,
          gymId: result.gymId,
          invoiceId: result.invoiceId,
        }, requestId)
        return NextResponse.json({
          received: true,
          result: result.status,
          outcome: result.outcome ?? null,
        })
      }
    }

    if (type === 'subscription.charge.succeeded') {
      return NextResponse.json({ error: 'missing_charge_id' }, { status: 400 })
    }

    // Cargo fallido sin detalle: se conserva el evento para auditoría y se
    // actualiza el estado de la suscripción sin inventar un importe.
    const result = await recordSubscriptionEvent({
      provider: CULQI_PROVIDER,
      eventId: culqiSubscriptionEventId(subscriptionId, readString(body.id) || type),
      eventType: type,
      payload: { notification: sanitizeNotification(body), subscriptionId },
      outcome: 'subscription_charge_failed',
      gymId: local.gymId,
      state,
    })
    revalidateBilling()
    log('warn', 'billing.culqi_subscription_charge_failed', {
      subscriptionId,
      result: result.status,
    }, requestId)
    return NextResponse.json({ received: true, result: result.status })
  }

  const result = await recordSubscriptionEvent({
    provider: CULQI_PROVIDER,
    eventId: culqiSubscriptionEventId(subscriptionId, type),
    eventType: type,
    payload: { notification: sanitizeNotification(body), subscription: { id: subscriptionId, status: snapshot?.status ?? null } },
    outcome: snapshot?.status ?? type,
    gymId: local.gymId,
    state,
  })
  revalidateBilling()
  log('info', 'billing.culqi_subscription_event', {
    type,
    subscriptionId,
    gymId: local.gymId,
    result: result.status,
  }, requestId)
  return NextResponse.json({ received: true, result: result.status })
}

/**
 * Webhook de Culqi.
 *
 * Culqi no publica una firma HMAC. La seguridad se basa en tres capas: Basic
 * Auth opcional configurado en el panel, reconsulta del recurso a la API
 * oficial y conciliación idempotente y validada por monto/moneda/factura.
 */
export async function POST(request: Request) {
  const requestId = request.headers.get('x-request-id') ?? null
  if (!culqiApiConfigured()) {
    console.error(JSON.stringify({ level: 'error', event: 'billing.culqi_webhook_not_configured' }))
    return NextResponse.json({ error: 'not_configured' }, { status: 503 })
  }

  const isProduction = process.env.NODE_ENV === 'production' || process.env.PULSO_ENV === 'production'
  if (culqiWebhookConfigured()) {
    const validAuth = verifyCulqiWebhookAuth({
      header: request.headers.get('authorization'),
      user: process.env.CULQI_WEBHOOK_USER?.trim() ?? '',
      password: process.env.CULQI_WEBHOOK_PASSWORD?.trim() ?? '',
    })
    if (!validAuth) {
      console.error(JSON.stringify({ level: 'warn', event: 'billing.culqi_webhook_invalid_auth', requestId }))
      return NextResponse.json({ error: 'invalid_auth' }, { status: 401 })
    }
  } else if (isProduction) {
    // En producción se exige autenticación fuerte; sin ella no se procesa nada.
    console.error(JSON.stringify({ level: 'error', event: 'billing.culqi_webhook_auth_not_configured' }))
    return NextResponse.json({ error: 'webhook_auth_not_configured' }, { status: 503 })
  } else {
    console.warn(JSON.stringify({ level: 'warn', event: 'billing.culqi_webhook_auth_not_configured', env: process.env.PULSO_ENV ?? process.env.NODE_ENV ?? 'unknown' }))
  }

  const parsedBody = await readLimitedJson(request)
  if (!parsedBody.ok) {
    return NextResponse.json({ error: parsedBody.status === 413 ? 'payload_too_large' : 'invalid_json' }, { status: parsedBody.status })
  }
  const body = (parsedBody.value && typeof parsedBody.value === 'object' && !Array.isArray(parsedBody.value)
    ? parsedBody.value : {}) as CulqiEvent

  const type = readString(body?.type).toLowerCase()
  const isSubscription = type.startsWith('subscription.')
  if (!isSubscription && !type.startsWith('charge.') && !type.startsWith('refund.')) {
    // Órdenes, tokens, clientes y planes no participan del cobro del SaaS.
    return NextResponse.json({ received: true, ignored: true })
  }

  try {
    if (isSubscription) return await handleSubscriptionEvent(type, body, requestId)

    const chargeId = extractCulqiChargeId(type, body?.data)
    if (!chargeId) {
      return NextResponse.json({ error: 'missing_charge_id' }, { status: 400 })
    }

    const charge = await fetchCulqiCharge(chargeId)
    const outcome = mapCulqiChargeOutcome(charge)
    const payment = toProviderPayment(charge)
    const eventId = culqiEventId(charge.id, outcome)

    const result = await recordProviderEvent({
      provider: CULQI_PROVIDER,
      eventId,
      eventType: 'payment',
      payload: {
        notification: sanitizeNotification(body ?? { type, data: { id: chargeId } }),
        charge: {
          id: charge.id,
          amountCents: charge.amountCents,
          refundedCents: charge.refundedCents,
          currency: charge.currency,
          paid: charge.paid,
          disputed: charge.disputed,
          outcomeType: charge.outcomeType,
          outcomeCode: charge.outcomeCode,
          declineCode: charge.declineCode,
        },
      },
      payment,
      outcome,
    })

    if (result.status === 'processed') {
      revalidateBilling()
      console.info(JSON.stringify({
        level: 'info',
        event: 'billing.culqi_webhook_processed',
        eventId,
        requestId,
        outcome: result.outcome,
        gymId: result.gymId,
        invoiceId: result.invoiceId,
      }))
    } else if (result.status === 'unmatched') {
      console.warn(JSON.stringify({
        level: 'warn',
        event: 'billing.culqi_webhook_unmatched',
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
      event: 'billing.culqi_webhook_failed',
      type,
      requestId,
      message: error instanceof Error ? error.message : String(error),
    }))
    return NextResponse.json({ error: 'processing_failed' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405 })
}
