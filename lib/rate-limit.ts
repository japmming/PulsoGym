import { pool } from '@/lib/db'
import { rateLimitAllows, rateLimitKey } from '@/lib/rate-limit-core'

/**
 * Contador atómico persistente sobre la tabla `rateLimit` de Better Auth.
 * Una sola sentencia UPSERT evita la carrera entre lectura y escritura en
 * instancias serverless distintas, y comparte almacenamiento con el rate limit
 * de inicio de sesión.
 */
export async function consumeRateLimit(
  scope: string,
  actorId: string,
  maxAttempts: number,
  windowMs: number,
): Promise<boolean> {
  const key = rateLimitKey(scope, actorId)
  const now = Date.now()
  const { rows } = await pool.query<{ count: number }>(
    `insert into "rateLimit" ("key", "count", "lastRequest")
     values ($1, 1, $2)
     on conflict ("key") do update
     set "count" = case when $2 - "rateLimit"."lastRequest" >= $3 then 1 else "rateLimit"."count" + 1 end,
         "lastRequest" = $2
     returning "count"`,
    [key, now, windowMs],
  )
  return rateLimitAllows(rows[0] ?? null, maxAttempts)
}

export function assertWithinRateLimit(
  scope: string,
  actorId: string,
  maxAttempts: number,
  windowMs: number,
  message = 'Demasiados intentos. Espera unos minutos antes de volver a intentarlo.',
): Promise<void> {
  return consumeRateLimit(scope, actorId, maxAttempts, windowMs).then(allowed => {
    if (!allowed) throw new Error(message)
  })
}
