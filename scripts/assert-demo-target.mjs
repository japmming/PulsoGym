/**
 * Guardia para sembrar datos ficticios sólo en ambientes no productivos.
 *
 * Uso directo:
 *   npm run guard:demo
 *   PULSO_ALLOWED_DB_HOSTS=ep-qa-pooler.region.aws.neon.tech npm run guard:demo
 *
 * También la llaman `seed-demo.mjs` y `seed-notifications.mjs` antes de tocar
 * la base de datos. Bloquea tres cosas: ambiente productivo, host de BD no
 * permitido (cuando se declara la lista) y gimnasios reales protegidos.
 */
import { pathToFileURL } from 'node:url'
import nextEnv from '@next/env'
import pg from 'pg'

const { loadEnvConfig } = nextEnv

export const DEFAULT_DEMO_GYM_SLUG = 'my-gympro-75e482'

const DEFAULT_PROTECTED_GYM_IDS = ['91925e14-0006-4c00-8752-7beafb4a40c4']
const DEFAULT_PROTECTED_EMAILS = ['jose280726@gmail.com']

/** El argumento --gym=slug manda, luego DEMO_GYM_SLUG y finalmente el slug demo. */
export function demoGymSlug(argv = process.argv.slice(2), env = process.env) {
  const flag = argv.find(arg => arg.startsWith('--gym='))?.slice(6)?.trim()
  return flag || env.DEMO_GYM_SLUG?.trim() || DEFAULT_DEMO_GYM_SLUG
}

/** `PULSO_ENV` manda: en Vercel QA el valor de VERCEL_ENV también es "production". */
export function environmentName(env = process.env) {
  const explicit = env.PULSO_ENV?.trim().toLowerCase()
  if (explicit) return explicit
  if (env.VERCEL_ENV?.trim()) return env.VERCEL_ENV.trim().toLowerCase()
  return env.NODE_ENV === 'production' ? 'production' : 'development'
}

function splitList(value) {
  return (value ?? '')
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean)
}

function databaseHost(connectionString) {
  try {
    return new URL(connectionString).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Valida ambiente, DATABASE_URL y host permitido sin conectarse a la BD.
 * Devuelve los valores ya normalizados para que los seeds puedan reutilizarlos.
 */
export function assertSeedEnvironment(env = process.env) {
  const problems = []
  const environment = environmentName(env)

  if (!env.DATABASE_URL?.trim()) {
    problems.push('Falta DATABASE_URL. Apunta a una base de datos de dev o QA.')
  }

  if (environment === 'production' || environment === 'prod') {
    problems.push(
      `El ambiente efectivo es "${environment}". La siembra demo está prohibida en producción ` +
      '(define PULSO_ENV=dev o PULSO_ENV=qa para el ambiente de pruebas).',
    )
  }

  const host = env.DATABASE_URL?.trim() ? databaseHost(env.DATABASE_URL) : null
  if (env.DATABASE_URL?.trim() && !host) {
    problems.push('DATABASE_URL no tiene un formato de URL de conexión válido.')
  }

  const allowedHosts = splitList(env.PULSO_ALLOWED_DB_HOSTS)
  if (host && allowedHosts.length > 0 && !allowedHosts.includes(host)) {
    problems.push(
      `El host de BD "${host}" no está en PULSO_ALLOWED_DB_HOSTS (${allowedHosts.join(', ')}).`,
    )
  }

  if (problems.length > 0) {
    throw new Error(`Guardia demo rechazó la siembra:\n- ${problems.join('\n- ')}`)
  }

  return { environment, host, allowedHosts }
}

/**
 * Comprueba que el gimnasio objetivo existe y no es uno de los gimnasios reales.
 * Si no se recibe un pool, crea uno propio y lo cierra al terminar.
 */
export async function assertDemoTarget({ pool, slug = demoGymSlug(), env = process.env } = {}) {
  const context = assertSeedEnvironment(env)
  const ownsPool = !pool
  const activePool = pool ?? new pg.Pool({ connectionString: env.DATABASE_URL })

  try {
    const { rows } = await activePool.query(
      `select g.id, g.name, g.slug, u.email
       from gym_profiles g left join "user" u on u.id = g."userId"
       where g.slug = $1 limit 1`,
      [slug],
    )
    const gym = rows[0]

    if (!gym) {
      throw new Error(`Guardia demo: no existe un gimnasio con slug "${slug}". Usa --gym=tu-slug.`)
    }

    const protectedIds = new Set([
      ...DEFAULT_PROTECTED_GYM_IDS,
      ...splitList(env.PULSO_PROTECTED_GYM_IDS),
    ])
    const protectedEmails = new Set([
      ...DEFAULT_PROTECTED_EMAILS,
      ...splitList(env.PULSO_PROTECTED_GYM_EMAILS),
    ])
    const email = gym.email?.trim().toLowerCase() ?? ''

    if (protectedIds.has(gym.id) || (email && protectedEmails.has(email))) {
      throw new Error(
        `Guardia demo: el gimnasio "${gym.name}" (${gym.slug}) está protegido. ` +
        'Nunca siembres datos ficticios sobre un gimnasio real.',
      )
    }

    return { ...gym, environment: context.environment }
  } finally {
    if (ownsPool) await activePool.end()
  }
}

const invokedDirectly = Boolean(
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href,
)

if (invokedDirectly) {
  loadEnvConfig(process.cwd())
  assertDemoTarget()
    .then((gym) => {
      console.log(`Guardia OK: "${gym.name}" (${gym.slug}) · ambiente ${gym.environment}`)
    })
    .catch((error) => {
      console.error(`Guardia FAIL: ${error instanceof Error ? error.message : error}`)
      process.exitCode = 1
    })
}
