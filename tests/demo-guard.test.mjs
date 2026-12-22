import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_DEMO_GYM_SLUG,
  assertDemoTarget,
  assertSeedEnvironment,
  demoGymSlug,
  environmentName,
} from '../scripts/assert-demo-target.mjs'

const qaUrl = 'postgresql://qa:qa@ep-qa-pooler.region.aws.neon.tech/pulso?sslmode=verify-full'

function baseEnv(overrides = {}) {
  return {
    DATABASE_URL: qaUrl,
    PULSO_ENV: 'qa',
    ...overrides,
  }
}

function fakePool(gym) {
  return {
    ended: false,
    async query() {
      return { rows: gym ? [gym] : [] }
    },
    async end() {
      this.ended = true
    },
  }
}

test('el slug objetivo respeta --gym, luego DEMO_GYM_SLUG y luego el valor por defecto', () => {
  assert.equal(demoGymSlug(['--gym=otro-gym'], baseEnv()), 'otro-gym')
  assert.equal(demoGymSlug([], baseEnv({ DEMO_GYM_SLUG: 'desde-env' })), 'desde-env')
  assert.equal(demoGymSlug([], baseEnv()), DEFAULT_DEMO_GYM_SLUG)
})

test('PULSO_ENV manda sobre VERCEL_ENV y NODE_ENV', () => {
  assert.equal(environmentName(baseEnv()), 'qa')
  assert.equal(environmentName({ VERCEL_ENV: 'production', NODE_ENV: 'production' }), 'production')
  assert.equal(environmentName({ VERCEL_ENV: 'preview' }), 'preview')
  assert.equal(environmentName({ NODE_ENV: 'production' }), 'production')
  assert.equal(environmentName({}), 'development')
})

test('la guardia permite dev/QA y rechaza producción, URL ausente y hosts ajenos', () => {
  assert.deepEqual(assertSeedEnvironment(baseEnv()), {
    environment: 'qa',
    host: 'ep-qa-pooler.region.aws.neon.tech',
    allowedHosts: [],
  })

  assert.throws(
    () => assertSeedEnvironment(baseEnv({ PULSO_ENV: 'production' })),
    /producción/,
  )
  assert.throws(
    () => assertSeedEnvironment(baseEnv({ DATABASE_URL: '' })),
    /DATABASE_URL/,
  )
  assert.throws(
    () => assertSeedEnvironment(baseEnv({ PULSO_ALLOWED_DB_HOSTS: 'ep-otro-pooler.neon.tech' })),
    /PULSO_ALLOWED_DB_HOSTS/,
  )
})

test('la guardia bloquea el gimnasio real por id y por correo', async () => {
  const realGym = {
    id: '91925e14-0006-4c00-8752-7beafb4a40c4',
    name: 'Mega Wolf',
    slug: 'mega-wolf',
    email: 'dueño-real@example.com',
  }
  const pool = fakePool(realGym)

  await assert.rejects(
    assertDemoTarget({ pool, slug: realGym.slug, env: baseEnv() }),
    /protegido/,
  )

  const emailGym = { ...realGym, id: 'otro-id', email: 'Jose280726@gmail.com' }
  await assert.rejects(
    assertDemoTarget({ pool: fakePool(emailGym), slug: 'otro-slug', env: baseEnv() }),
    /protegido/,
  )
})

test('la guardia acepta el gimnasio demo y no cierra un pool inyectado', async () => {
  const demoGym = {
    id: '79d7c4da-10f0-4d15-ad7e-0996140a5ef2',
    name: 'My GymPro',
    slug: DEFAULT_DEMO_GYM_SLUG,
    email: 'frank.david1997@gmail.com',
  }
  const pool = fakePool(demoGym)

  const result = await assertDemoTarget({ pool, slug: demoGym.slug, env: baseEnv() })

  assert.equal(result.id, demoGym.id)
  assert.equal(result.environment, 'qa')
  assert.equal(pool.ended, false)
})

test('la guardia falla si el slug objetivo no existe', async () => {
  await assert.rejects(
    assertDemoTarget({ pool: fakePool(null), slug: 'no-existe', env: baseEnv() }),
    /no existe un gimnasio/,
  )
})
