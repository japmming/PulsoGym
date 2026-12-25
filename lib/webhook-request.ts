/** Límites y saneamiento compartidos por los webhooks de facturación. */

export const MAX_WEBHOOK_BODY_BYTES = 64 * 1024

/** Lee un cuerpo JSON con tope estricto de bytes, incluso sin `content-length`. */
export async function readLimitedJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 }> {
  const declared = Number(request.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BODY_BYTES) return { ok: false, status: 413 }

  if (!request.body) return { ok: false, status: 400 }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_WEBHOOK_BODY_BYTES) {
        await reader.cancel().catch(() => {})
        return { ok: false, status: 413 }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8').decode(merged)) }
  } catch {
    return { ok: false, status: 400 }
  }
}

function shortString(value: unknown, max = 120): string | null {
  if (typeof value === 'string') return value.trim().slice(0, max)
  if (typeof value === 'number' || typeof value === 'bigint') return String(value).slice(0, max)
  return null
}

/**
 * Lista blanca de campos para `saas_payment_events.payload`: evita guardar PII
 * (correos, teléfonos, datos de tarjeta o metadatos arbitrarios) en la BD.
 */
export function sanitizeNotification(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const raw = value as Record<string, unknown>
  const result: Record<string, unknown> = {}
  const id = shortString(raw.id, 64)
  const type = shortString(raw.type ?? raw.topic, 64)
  const action = shortString(raw.action, 64)
  if (id) result.id = id
  if (type) result.type = type
  if (action) result.action = action
  const data = raw.data
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const nested = data as Record<string, unknown>
    const dataId = shortString(nested.id ?? nested.payment_id, 64)
    if (dataId) result.data = { id: dataId }
  }
  return result
}
