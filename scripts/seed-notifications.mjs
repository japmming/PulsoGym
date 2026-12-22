/**
 * Datos ficticios para validar las alertas de la campanita.
 * Uso:
 *   npm run seed:notifications          -> inserta/actualiza los casos de prueba
 *   npm run seed:notifications -- --clean -> elimina solo estos datos
 *
 * Todos los ids empiezan con a5000000-, así que es seguro ejecutarlo varias veces
 * y limpiar sin tocar los datos reales del gimnasio. Por defecto apunta al
 * gimnasio demo; usa --gym=otro-slug si necesitas probar en otro entorno.
 */
import nextEnv from '@next/env'
import pg from 'pg'
import { assertDemoTarget } from './assert-demo-target.mjs'

const { loadEnvConfig } = nextEnv
loadEnvConfig(process.cwd())
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

const clean = process.argv.includes('--clean')
const gymSlug = process.argv.find(arg => arg.startsWith('--gym='))?.slice(6) || process.env.DEMO_GYM_SLUG || 'my-gympro-75e482'
const seededId = (number) => `a5000000-0000-4000-8000-${String(number).padStart(12, '0')}`

function shiftDate(date, days) {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function birthdayFrom(year, monthDay) {
  const [, month, day] = monthDay.split('-').map(Number)
  const candidate = new Date(Date.UTC(year, month - 1, day))
  if (candidate.getUTCMonth() !== month - 1 || candidate.getUTCDate() !== day) return `${year}-03-01`
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL en .env.local')
  await assertDemoTarget({ pool, slug: gymSlug })

  const { rows } = await pool.query(
    'SELECT id, "userId", timezone FROM gym_profiles WHERE slug = $1 LIMIT 1',
    [gymSlug],
  )
  const gym = rows[0]
  if (!gym) throw new Error(`No existe un gimnasio con slug "${gymSlug}". Usa --gym=tu-slug.`)

  const gymId = gym.id
  const userId = gym.userId
  const timeZone = gym.timezone || 'America/Lima'
  const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

  if (clean) {
    await pool.query('DELETE FROM checkin_records WHERE "gymId" = $1 AND id LIKE $2', [gymId, 'a5000000-%'])
    await pool.query('DELETE FROM member_memberships WHERE "gymId" = $1 AND id LIKE $2', [gymId, 'a5000000-%'])
    await pool.query('DELETE FROM gym_members WHERE "gymId" = $1 AND id LIKE $2', [gymId, 'a5000000-%'])
    await pool.query('DELETE FROM membership_plans WHERE "gymId" = $1 AND id = $2', [gymId, seededId(900)])
    console.log(`Datos ficticios de notificaciones eliminados de ${gymSlug}.`)
    return
  }

  const existingPlans = await pool.query('SELECT id FROM membership_plans WHERE "gymId" = $1 AND is_active = true ORDER BY "createdAt" DESC LIMIT 1', [gymId])
  let planId = existingPlans.rows[0]?.id
  if (!planId) {
    planId = seededId(900)
    await pool.query(
      `INSERT INTO membership_plans (id, "gymId", "userId", name, description, price, duration_days, is_active)
       VALUES ($1, $2, $3, 'Plan demo notificaciones', 'Solo prueba', 99, 30, true)
       ON CONFLICT (id) DO NOTHING`,
      [planId, gymId, userId],
    )
  }

  const cases = [
    { n: 1, name: 'Carla Reyes', phone: '+51 987 111 222', start: -75, end: -45, visit: null, birthday: null, expect: 'Sin membresía · más de 1 mes' },
    { n: 2, name: 'Diego Morales', phone: '+51 987 333 444', start: -105, end: -75, visit: null, birthday: null, expect: 'Sin membresía · más de 2 meses' },
    { n: 3, name: 'María Solís', phone: '+51 987 555 666', start: 0, end: 30, visit: -60, birthday: null, expect: 'Membresía vigente · sin accesos' },
    { n: 4, name: 'Luis Vargas', phone: '+51 987 777 888', start: -28, end: 2, visit: -1, birthday: null, expect: 'Por vencer · crítico' },
    { n: 5, name: 'Sofía Rojas', phone: '+51 987 999 000', start: -15, end: 45, visit: -1, birthday: 0, expect: 'Cumpleaños hoy' },
    { n: 6, name: 'Pedro Nina', phone: '+51 944 111 333', start: -20, end: 40, visit: -10, birthday: 6, expect: 'Cumpleaños en 6 días' },
    { n: 7, name: 'Ana Torres', phone: '+51 944 555 777', start: -30, end: 60, visit: -5, birthday: 120, expect: 'Control · sin alertas' },
    { n: 8, name: 'Rosa Paredes', phone: null, start: -10, end: 20, visit: null, birthday: null, expect: 'Sin accesos · sin teléfono' },
  ]

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const item of cases) {
      const memberId = seededId(item.n)
      const membershipId = seededId(10 + item.n)
      const birthDate = item.birthday === null ? null : birthdayFrom(1994, shiftDate(today, item.birthday))
      await client.query(
        `INSERT INTO gym_members (id, "gymId", "userId", name, "documentNumber", phone, birth_date, email, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, birth_date = EXCLUDED.birth_date, status = 'active', "updatedAt" = now()`,
        [memberId, gymId, userId, item.name, `9000000${item.n}`, item.phone, birthDate, `notificaciones${item.n}@ejemplo.pe`],
      )
      await client.query(
        `INSERT INTO member_memberships (id, "gymId", "userId", "memberId", "member_name", "plan_id", starts_on, ends_on, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
         ON CONFLICT (id) DO UPDATE SET starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on, status = 'active'`,
        [membershipId, gymId, userId, memberId, item.name, planId, shiftDate(today, item.start), shiftDate(today, item.end)],
      )
      if (item.visit !== null) {
        const visitDate = shiftDate(today, item.visit)
        await client.query(
          `INSERT INTO checkin_records (id, "gymId", "userId", "membershipId", "memberName", "checkedAt", "localDate")
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET "checkedAt" = EXCLUDED."checkedAt", "localDate" = EXCLUDED."localDate"`,
          [seededId(20 + item.n), gymId, userId, membershipId, item.name, `${visitDate}T15:00:00Z`, visitDate],
        )
      }
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  const cutoff30 = shiftDate(today, -30)
  const cutoff60 = shiftDate(today, -60)
  const inSevenDays = shiftDate(today, 7)
  const [expiring, inactive, withoutMembership, overTwoMonths] = await Promise.all([
    pool.query('SELECT count(*)::int AS n FROM member_memberships mm JOIN gym_members gm ON gm.id = mm."memberId" WHERE mm."gymId" = $1 AND mm.status = $2 AND mm.starts_on <= $3 AND mm.ends_on BETWEEN $3 AND $4 AND gm.status = $2', [gymId, 'active', today, inSevenDays]),
    pool.query('SELECT count(*)::int AS n FROM member_memberships mm JOIN gym_members gm ON gm.id = mm."memberId" LEFT JOIN checkin_records cr ON cr."membershipId" = mm.id AND cr."localDate" >= $4 WHERE mm."gymId" = $1 AND mm.status = $2 AND gm.status = $2 AND mm.starts_on <= $3 AND mm.ends_on >= $3 AND cr.id IS NULL', [gymId, 'active', today, cutoff30]),
    pool.query('SELECT count(*)::int AS n FROM gym_members gm WHERE gm."gymId" = $1 AND gm.status = $2 AND NOT EXISTS (SELECT 1 FROM member_memberships mm WHERE mm."memberId" = gm.id AND mm.status = $2 AND mm.starts_on <= $3 AND mm.ends_on >= $3) AND EXISTS (SELECT 1 FROM member_memberships mm WHERE mm."memberId" = gm.id AND mm.ends_on < $4)', [gymId, 'active', today, cutoff30]),
    pool.query('SELECT count(*)::int AS n FROM gym_members gm WHERE gm."gymId" = $1 AND gm.status = $2 AND NOT EXISTS (SELECT 1 FROM member_memberships mm WHERE mm."memberId" = gm.id AND mm.status = $2 AND mm.starts_on <= $3 AND mm.ends_on >= $3) AND EXISTS (SELECT 1 FROM member_memberships mm WHERE mm."memberId" = gm.id AND mm.ends_on < $4)', [gymId, 'active', today, cutoff60]),
  ])

  console.log(`Fecha de referencia (${timeZone}): ${today}`)
  for (const item of cases) console.log(`  ${item.name.padEnd(16)} -> ${item.expect}`)
  console.log('Conteos en BD:')
  console.log(`  Por vencer en 7 días: ${expiring.rows[0].n}`)
  console.log(`  Vigentes sin accesos en 30 días: ${inactive.rows[0].n}`)
  console.log(`  Sin membresía hace más de 30 días: ${withoutMembership.rows[0].n} (${overTwoMonths.rows[0].n} con más de 60)`)
  console.log('Listo. Recarga el dashboard para ver las alertas en la campanita.')
}

main()
  .catch((error) => {
    console.error('FAIL:', error.message)
    process.exitCode = 1
  })
  .finally(() => pool.end())
