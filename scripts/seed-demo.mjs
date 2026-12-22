/**
 * Datos ficticios completos para probar Pulso sin tocar gimnasios reales.
 *
 * Uso:
 *   npm run seed:demo             -> reemplaza sólo los datos demo del gimnasio de prueba
 *   npm run seed:demo -- --clean  -> elimina sólo los datos demo
 *   npm run seed:demo -- --gym=mi-slug
 *
 * Por defecto apunta al gimnasio My GymPro (slug my-gympro-75e482). Todos los
 * ids empiezan con un prefijo reservado (d0000000, d1000000, ...), así que se
 * puede ejecutar varias veces sin duplicar filas ni tocar datos reales.
 */
import nextEnv from '@next/env'
import pg from 'pg'
import { assertDemoTarget } from './assert-demo-target.mjs'

const { loadEnvConfig } = nextEnv
loadEnvConfig(process.cwd())

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

const args = process.argv.slice(2)
const cleanOnly = args.includes('--clean')
const gymSlug = args.find(arg => arg.startsWith('--gym='))?.slice(6) || process.env.DEMO_GYM_SLUG || 'my-gympro-75e482'

const PREFIX = {
  plan: 'd0000000',
  member: 'd1000000',
  membership: 'd2000000',
  payment: 'd3000000',
  allocation: 'd4000000',
  cashSession: 'd5000000',
  cashExpense: 'd6000000',
  product: 'd7000000',
  sale: 'd8000000',
  saleItem: 'd9000000',
  classSession: 'da000000',
  reservation: 'db000000',
  checkin: 'dc000000',
}

const METHODS = ['cash', 'yape', 'transfer', 'card']

function seededId(prefix, number) {
  if (!Number.isInteger(number) || number < 1) throw new Error(`Id demo inválido: ${number}`)
  return `${prefix}-0000-4000-8000-${String(number).padStart(12, '0')}`
}

function dateIn(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date)
}

function shiftIsoDate(iso, days) {
  const value = new Date(`${iso}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

/** Lima no tiene horario de verano: -05:00 es estable para el demo peruano. */
function atLima(iso, time) {
  return new Date(`${iso}T${time}:00-05:00`)
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

const planDefs = [
  {
    key: 'mensual',
    name: 'Plan Mensual',
    description: 'Acceso libre a sala de musculación, cardio y clases grupales.',
    price: 120,
    durationDays: 30,
    classCredits: null,
  },
  {
    key: 'trimestral',
    name: 'Plan Trimestral',
    description: 'Tres meses de acceso con dos evaluaciones físicas incluidas.',
    price: 320,
    durationDays: 90,
    classCredits: null,
  },
  {
    key: 'semestral',
    name: 'Plan Semestral',
    description: 'Seis meses con seguimiento nutricional mensual y acceso total.',
    price: 580,
    durationDays: 180,
    classCredits: null,
  },
  {
    key: 'estudiante',
    name: 'Plan Estudiante',
    description: 'Tarifa especial para estudiantes con carné vigente.',
    price: 90,
    durationDays: 30,
    classCredits: 8,
  },
  {
    key: 'diario',
    name: 'Pase Diario',
    description: 'Acceso por un día a sala, cardio y una clase grupal.',
    price: 15,
    durationDays: 1,
    classCredits: 1,
  },
  {
    key: 'anual',
    name: 'Plan Anual (descontinuado)',
    description: 'Plan de referencia que ya no se ofrece a nuevos socios.',
    price: 1000,
    durationDays: 365,
    classCredits: null,
    isActive: false,
  },
]

const today = dateIn('America/Lima')
const birthdayFromOffset = (offset, year) => {
  const monthDay = shiftIsoDate(today, offset).slice(5)
  return `${year}-${monthDay}`
}

const memberDefs = [
  { name: 'Ana Lucía Torres', document: '45871230', phone: '+51 987 654 321', birthDate: '1996-03-14', email: 'ana.torres@ejemplo.pe', joined: -180 },
  { name: 'Carlos Mendoza', document: '41235678', phone: '+51 987 112 233', birthDate: '1991-07-22', email: 'carlos.mendoza@ejemplo.pe', joined: -220 },
  { name: 'María Fernanda Rojas', document: '72345611', phone: '+51 987 223 344', birthDate: '1999-11-02', email: 'maria.rojas@ejemplo.pe', joined: -90 },
  { name: 'Luis Alberto Vargas', document: '09876543', phone: '+51 987 334 455', birthDate: '1988-01-19', email: 'luis.vargas@ejemplo.pe', joined: -140 },
  { name: 'Sofía Ramírez', document: '73456722', phone: '+51 987 445 566', birthDate: '1997-06-08', email: 'sofia.ramirez@ejemplo.pe', joined: -200 },
  { name: 'Diego Morales', document: '44556677', phone: '+51 987 556 677', birthDate: '1993-09-30', email: 'diego.morales@ejemplo.pe', joined: -260 },
  { name: 'Carla Reyes', document: '45667788', phone: '+51 987 667 788', birthDate: '1995-04-12', email: 'carla.reyes@ejemplo.pe', joined: -240 },
  { name: 'Pedro Núñez', document: '46778899', phone: '+51 987 778 899', birthDate: '1987-12-05', email: 'pedro.nunez@ejemplo.pe', joined: -300 },
  { name: 'Rosa Paredes', document: '47889900', phone: '+51 987 889 900', birthDate: '1992-08-17', email: 'rosa.paredes@ejemplo.pe', joined: -210 },
  { name: 'Jorge Salazar', document: '48990011', phone: '+51 944 111 222', birthDate: '1990-02-25', email: 'jorge.salazar@ejemplo.pe', joined: -100 },
  { name: 'Valeria Castillo', document: '49001122', phone: '+51 944 222 333', birthDate: '1998-10-09', email: 'valeria.castillo@ejemplo.pe', joined: -80 },
  { name: 'Andrés Gutiérrez', document: '40112233', phone: '+51 944 333 444', birthDate: '1994-05-21', email: 'andres.gutierrez@ejemplo.pe', joined: -160 },
  { name: 'Camila Flores', document: '41223344', phone: '+51 944 444 555', birthDate: '2000-01-11', email: 'camila.flores@ejemplo.pe', joined: -70 },
  { name: 'Mateo Ríos', document: '42334455', phone: '+51 944 555 666', birthDate: '1996-09-03', email: 'mateo.rios@ejemplo.pe', joined: -190 },
  { name: 'Lucía Herrera', document: '43445566', phone: '+51 944 666 777', birthDate: '1993-03-28', email: 'lucia.herrera@ejemplo.pe', joined: -85 },
  { name: 'Sebastián Cruz', document: '44556678', phone: '+51 944 777 888', birthDate: '1999-12-16', email: 'sebastian.cruz@ejemplo.pe', joined: -45 },
  { name: 'Daniela Chávez', document: '45667789', phone: '+51 944 888 999', birthDate: '1991-11-24', email: 'daniela.chavez@ejemplo.pe', joined: -230 },
  { name: 'Gabriel Soto', document: '46778890', phone: '+51 944 999 000', birthDate: '1989-07-07', email: 'gabriel.soto@ejemplo.pe', joined: -150 },
  { name: 'Paula Medina', document: '47889901', phone: '+51 966 111 222', birthDate: birthdayFromOffset(0, 1996), email: 'paula.medina@ejemplo.pe', joined: -75 },
  { name: 'Renzo Aguilar', document: '48990012', phone: '+51 966 222 333', birthDate: birthdayFromOffset(4, 1994), email: 'renzo.aguilar@ejemplo.pe', joined: -95 },
  { name: 'Alejandra Ponce', document: '49001123', phone: '+51 966 333 444', birthDate: '1997-02-14', email: 'alejandra.ponce@ejemplo.pe', joined: -120 },
  { name: 'Marco Antonio León', document: '40112234', phone: '+51 966 444 555', birthDate: '1992-06-01', email: 'marco.leon@ejemplo.pe', joined: -110 },
  { name: 'Fiorella Rojas', document: '41223345', phone: '+51 966 555 666', birthDate: '1998-04-19', email: 'fiorella.rojas@ejemplo.pe', joined: -130 },
  { name: 'Nicolás Cárdenas', document: '42334456', phone: '+51 966 666 777', birthDate: '1995-10-27', email: 'nicolas.cardenas@ejemplo.pe', joined: -60 },
  { name: 'Karla Villanueva', document: '43445567', phone: '+51 966 777 888', birthDate: '1990-08-08', email: 'karla.villanueva@ejemplo.pe', joined: -170 },
  { name: 'Bruno Salinas', document: '44556679', phone: '+51 966 888 999', birthDate: '1986-05-15', email: 'bruno.salinas@ejemplo.pe', joined: -280 },
]

const membershipDefs = [
  { member: 0, plan: 'mensual', start: -20, status: 'active' },
  { member: 1, plan: 'trimestral', start: -40, status: 'active' },
  { member: 2, plan: 'mensual', start: -28, status: 'active' },
  { member: 3, plan: 'mensual', start: -29, status: 'active' },
  { member: 4, plan: 'semestral', start: -110, status: 'active' },
  { member: 5, plan: 'mensual', start: -80, status: 'active' },
  { member: 6, plan: 'mensual', start: -75, status: 'active' },
  { member: 7, plan: 'trimestral', start: -150, status: 'active' },
  { member: 8, plan: 'mensual', start: -62, status: 'active' },
  { member: 9, plan: 'mensual', start: -5, status: 'active' },
  { member: 10, plan: 'mensual', start: -12, status: 'active' },
  { member: 11, plan: 'trimestral', start: -55, status: 'active' },
  { member: 12, plan: 'mensual', start: -10, status: 'paused', pausedOn: -3, pausedUntil: 10 },
  { member: 13, plan: 'trimestral', start: -60, status: 'paused', pausedOn: -7, pausedUntil: null },
  { member: 14, plan: 'mensual', start: -25, status: 'active' },
  { member: 15, plan: 'mensual', start: -3, status: 'active' },
  { member: 16, plan: 'semestral', start: -100, status: 'active' },
  { member: 17, plan: 'mensual', start: -15, status: 'active' },
  { member: 18, plan: 'mensual', start: -15, status: 'active' },
  { member: 19, plan: 'mensual', start: -18, status: 'active' },
  { member: 20, plan: 'trimestral', start: -30, status: 'active' },
  { member: 21, plan: 'mensual', start: -22, status: 'active' },
  { member: 22, plan: 'mensual', start: -27, status: 'active' },
  { member: 23, plan: 'mensual', start: -8, status: 'active' },
  { member: 24, plan: 'trimestral', start: -45, status: 'active' },
  { member: 25, plan: 'mensual', start: -70, status: 'cancelled', canceledOffset: -36 },
]

const productDefs = [
  { key: 'agua', name: 'Agua mineral 625 ml', sku: 'BEB-001', category: 'Bebidas', price: 3, cost: 1.2, stock: 48, minStock: 12 },
  { key: 'gatorade', name: 'Gatorade 500 ml', sku: 'BEB-002', category: 'Bebidas', price: 6, cost: 3, stock: 16, minStock: 8 },
  { key: 'energizante', name: 'Bebida energética', sku: 'BEB-003', category: 'Bebidas', price: 8, cost: 4.5, stock: 25, minStock: 10 },
  { key: 'whey', name: 'Proteína Whey 1 kg', sku: 'SUP-001', category: 'Suplementos', price: 120, cost: 78, stock: 7, minStock: 5 },
  { key: 'barra', name: 'Barra proteica', sku: 'SUP-002', category: 'Suplementos', price: 8, cost: 4, stock: 8, minStock: 10 },
  { key: 'preentreno', name: 'Pre-entreno 300 g', sku: 'SUP-003', category: 'Suplementos', price: 85, cost: 55, stock: 4, minStock: 5 },
  { key: 'creatina', name: 'Creatina 300 g', sku: 'SUP-004', category: 'Suplementos', price: 95, cost: 60, stock: 6, minStock: 3 },
  { key: 'guantes', name: 'Guantes de entrenamiento', sku: 'ACC-001', category: 'Accesorios', price: 45, cost: 22, stock: 9, minStock: 4 },
  { key: 'shaker', name: 'Shaker Pulso', sku: 'ACC-002', category: 'Accesorios', price: 25, cost: 10, stock: 14, minStock: 5 },
  { key: 'toalla', name: 'Toalla microfibra', sku: 'ACC-003', category: 'Accesorios', price: 35, cost: 14, stock: 2, minStock: 6 },
  { key: 'banda', name: 'Banda elástica', sku: 'ACC-004', category: 'Accesorios', price: 30, cost: 12, stock: 18, minStock: 5 },
  { key: 'camiseta', name: 'Camiseta Pulso', sku: 'ROP-001', category: 'Ropa', price: 65, cost: 28, stock: 11, minStock: 3 },
  { key: 'short', name: 'Short deportivo', sku: 'ROP-002', category: 'Ropa', price: 79, cost: 35, stock: 0, minStock: 4 },
  { key: 'cinturon', name: 'Cinturón de cuero', sku: 'ACC-005', category: 'Accesorios', price: 90, cost: 50, stock: 3, minStock: 2, isActive: false },
]

const checkinParticipants = new Set([1, 2, 4, 10, 12, 15, 16, 17, 19, 20, 22, 23, 24, 25])

const classDefs = [
  { offset: -1, time: '18:00', name: 'Spinning', coach: 'Karla Ruiz', durationMinutes: 45, capacity: 20, category: 'CARDIO', attendees: [1, 4, 9, 24] },
  { offset: 0, time: '18:00', name: 'Full Body', coach: 'Karla Ruiz', durationMinutes: 60, capacity: 16, category: 'FUERZA', attendees: [1, 9, 15, 18, 19] },
  { offset: 1, time: '07:00', name: 'Pilates Mat', coach: 'Andrea Silva', durationMinutes: 50, capacity: 12, category: 'PILATES', attendees: [2, 14, 18, 22] },
  { offset: 1, time: '19:00', name: 'Cross Training', coach: 'Marco Díaz', durationMinutes: 60, capacity: 20, category: 'CARDIO', attendees: [1, 11, 15, 23, 24] },
  { offset: 2, time: '18:30', name: 'Yoga Flow', coach: 'Lucía Paz', durationMinutes: 60, capacity: 15, category: 'BIENESTAR', attendees: [3, 4, 10, 18] },
  { offset: 3, time: '07:00', name: 'Funcional', coach: 'Marco Díaz', durationMinutes: 45, capacity: 18, category: 'FUERZA', attendees: [2, 9, 11, 15, 22] },
  { offset: 5, time: '18:00', name: 'HIIT', coach: 'Andrea Silva', durationMinutes: 45, capacity: 16, category: 'CARDIO', attendees: [1, 14, 19, 23] },
]

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL en .env.local')
  await assertDemoTarget({ pool, slug: gymSlug })

  const { rows: gymRows } = await pool.query(
    `select g.id, g."userId", g.name, g.slug, g.timezone, g.currency, u.email
     from gym_profiles g left join "user" u on u.id = g."userId"
     where g.slug = $1 limit 1`,
    [gymSlug],
  )
  const gym = gymRows[0]
  if (!gym) throw new Error(`No existe un gimnasio con slug "${gymSlug}". Usa --gym=tu-slug.`)

  console.log(`Gimnasio demo: ${gym.name} (${gym.slug}) · ${gym.email ?? 'sin correo'}`)

  if (cleanOnly) {
    await cleanup(gym.id)
    console.log('Datos demo eliminados. Los datos reales del gimnasio no se tocaron.')
    return
  }

  const planByKey = new Map()
  const plans = planDefs.map((def, index) => {
    const plan = { ...def, id: seededId(PREFIX.plan, index + 1) }
    planByKey.set(def.key, plan)
    return plan
  })

  const members = memberDefs.map((def, index) => ({
    ...def,
    id: seededId(PREFIX.member, index + 1),
    status: def.name === 'Gabriel Soto' ? 'inactive' : 'active',
  }))
  const memberByIndex = index => members[index]

  const memberships = membershipDefs.map((def, index) => {
    const member = memberByIndex(def.member)
    const plan = planByKey.get(def.plan)
    if (!member || !plan) throw new Error(`Definición de membresía inválida: ${index}`)
    const startsOn = shiftIsoDate(today, def.start)
    const endsOn = shiftIsoDate(startsOn, plan.durationDays - 1)
    return {
      id: seededId(PREFIX.membership, index + 1),
      member,
      plan,
      startsOn,
      endsOn,
      status: def.status,
      pausedOn: def.pausedOn === undefined ? null : shiftIsoDate(today, def.pausedOn),
      pausedUntil: def.pausedUntil === undefined || def.pausedUntil === null ? null : shiftIsoDate(today, def.pausedUntil),
      canceledAt: def.canceledOffset === undefined ? null : atLima(shiftIsoDate(today, def.canceledOffset), '10:00'),
    }
  })
  const membershipByMember = new Map(memberships.map(item => [item.member.id, item]))

  const payments = []
  const allocations = []

  function addPayment(payment, allocationAmount = 0) {
    const id = seededId(PREFIX.payment, payments.length + 1)
    const record = {
      ...payment,
      id,
      reference: `PUL-DEMO-${String(payments.length + 1).padStart(3, '0')}`,
    }
    payments.push(record)
    if (allocationAmount > 0) {
      allocations.push({
        id: seededId(PREFIX.allocation, allocations.length + 1),
        paymentId: id,
        amount: allocationAmount,
        method: record.method,
        note: record.allocationNote ?? 'Abono demo',
        createdAt: record.allocationAt ?? record.paidAt ?? record.createdAt,
        businessDate: dateIn('America/Lima', record.allocationAt ?? record.paidAt ?? record.createdAt),
      })
    }
    return record
  }

  // Cobros cobrados que activaron cada membresía.
  memberships.forEach((membership, index) => {
    const createdAt = atLima(membership.startsOn, index % 2 === 0 ? '10:15' : '17:40')
    addPayment({
      memberId: membership.member.id,
      memberName: membership.member.name,
      description: membership.plan.name,
      amount: membership.plan.price,
      amountPaid: membership.plan.price,
      method: METHODS[index % METHODS.length],
      status: 'paid',
      dueDate: null,
      paidAt: createdAt,
      createdAt,
      memberStart: membership.startsOn,
      planId: membership.plan.id,
      startsOn: membership.startsOn,
      membershipId: membership.id,
      voidedAt: null,
      voidReason: null,
      allocationNote: 'Pago de membresía',
      allocationAt: createdAt,
    }, membership.plan.price)
  })

  // Cuentas por cobrar: una pendiente, dos vencidas y dos con abono parcial.
  addPayment({
    memberId: members[10].id, memberName: members[10].name, description: planByKey.get('mensual').name,
    amount: 120, amountPaid: 0, method: 'yape', status: 'pending', dueDate: shiftIsoDate(today, 2),
    paidAt: null, createdAt: atLima(shiftIsoDate(today, -1), '11:20'), planId: planByKey.get('mensual').id,
    startsOn: null, membershipId: null, voidedAt: null, voidReason: null,
  })
  addPayment({
    memberId: members[4].id, memberName: members[4].name, description: planByKey.get('semestral').name,
    amount: 580, amountPaid: 0, method: 'transfer', status: 'pending', dueDate: shiftIsoDate(today, 5),
    paidAt: null, createdAt: atLima(shiftIsoDate(today, -1), '16:05'), planId: planByKey.get('semestral').id,
    startsOn: null, membershipId: null, voidedAt: null, voidReason: null,
  })
  addPayment({
    memberId: members[20].id, memberName: members[20].name, description: planByKey.get('trimestral').name,
    amount: 320, amountPaid: 0, method: 'cash', status: 'overdue', dueDate: shiftIsoDate(today, -6),
    paidAt: null, createdAt: atLima(shiftIsoDate(today, -10), '12:10'), planId: planByKey.get('trimestral').id,
    startsOn: null, membershipId: null, voidedAt: null, voidReason: null,
  })
  addPayment({
    memberId: members[25].id, memberName: members[25].name, description: planByKey.get('mensual').name,
    amount: 120, amountPaid: 50, method: 'cash', status: 'overdue', dueDate: shiftIsoDate(today, -12),
    paidAt: null, createdAt: atLima(shiftIsoDate(today, -20), '15:20'), planId: planByKey.get('mensual').id,
    startsOn: null, membershipId: null, voidedAt: null, voidReason: null,
    allocationNote: 'Abono parcial en recepción', allocationAt: atLima(shiftIsoDate(today, -18), '15:25'),
  }, 50)
  addPayment({
    memberId: members[6].id, memberName: members[6].name, description: planByKey.get('mensual').name,
    amount: 120, amountPaid: 40, method: 'yape', status: 'overdue', dueDate: shiftIsoDate(today, -38),
    paidAt: null, createdAt: atLima(shiftIsoDate(today, -45), '09:50'), planId: planByKey.get('mensual').id,
    startsOn: null, membershipId: null, voidedAt: null, voidReason: null,
    allocationNote: 'Primer abono por Yape', allocationAt: atLima(shiftIsoDate(today, -44), '10:05'),
  }, 40)

  // Servicio suelto cobrado y un cobro anulado para probar filtros y auditoría.
  const servicePaidAt = atLima(shiftIsoDate(today, -2), '18:10')
  addPayment({
    memberId: members[5].id, memberName: members[5].name, description: 'Evaluación física y plan nutricional',
    amount: 50, amountPaid: 50, method: 'cash', status: 'paid', dueDate: null,
    paidAt: servicePaidAt, createdAt: servicePaidAt, planId: null, startsOn: null, membershipId: null,
    voidedAt: null, voidReason: null, allocationNote: 'Servicio adicional', allocationAt: servicePaidAt,
  }, 50)
  const voidedPaidAt = atLima(shiftIsoDate(today, -6), '13:30')
  addPayment({
    memberId: members[9].id, memberName: members[9].name, description: 'Plan Mensual (registro duplicado)',
    amount: 120, amountPaid: 120, method: 'cash', status: 'voided', dueDate: null,
    paidAt: voidedPaidAt, createdAt: voidedPaidAt, planId: planByKey.get('mensual').id, startsOn: null,
    membershipId: null, voidedAt: atLima(shiftIsoDate(today, -5), '09:10'), voidReason: 'Pago duplicado',
    allocationNote: 'Cobro original anulado', allocationAt: voidedPaidAt,
  }, 120)

  // Catálogo y ventas POS.
  const products = productDefs.map((def, index) => ({
    ...def,
    id: seededId(PREFIX.product, index + 1),
    isActive: def.isActive ?? true,
    createdAt: atLima(shiftIsoDate(today, -180), '10:00'),
  }))
  const productByKey = new Map(products.map(product => [product.key, product]))
  const sellable = products.filter(product => product.isActive && product.stock > 0 && product.key !== 'short')

  const random = mulberry32(0x5eed2026)
  const sales = []
  const saleItems = []
  const saleCount = 42

  function buildSale(index, dayOffset, forcedMethod) {
    const localDate = shiftIsoDate(today, dayOffset)
    const method = forcedMethod ?? METHODS[Math.floor(random() * METHODS.length)]
    const itemCount = 1 + Math.floor(random() * 3)
    const picked = new Set()
    const lines = []
    while (lines.length < itemCount) {
      const product = sellable[Math.floor(random() * sellable.length)]
      if (!product || picked.has(product.key)) continue
      picked.add(product.key)
      const quantity = 1 + Math.floor(random() * 2)
      lines.push({ product, quantity })
    }
    const total = round2(lines.reduce((sum, line) => sum + line.product.price * line.quantity, 0))
    const costTotal = round2(lines.reduce((sum, line) => sum + line.product.cost * line.quantity, 0))
    const useMember = random() < 0.35
    const member = useMember ? members[Math.floor(random() * members.length)] : null
    const createdAt = atLima(localDate, `${String(9 + Math.floor(random() * 11)).padStart(2, '0')}:${String(Math.floor(random() * 60)).padStart(2, '0')}`)
    const sale = {
      id: seededId(PREFIX.sale, index + 1),
      localDate,
      memberId: member?.id ?? null,
      memberName: member?.name ?? null,
      total,
      costTotal,
      method,
      createdAt,
      voidedAt: null,
      voidReason: null,
    }
    sales.push(sale)
    lines.forEach(({ product, quantity }) => {
      saleItems.push({
        id: seededId(PREFIX.saleItem, saleItems.length + 1),
        saleId: sale.id,
        product,
        quantity,
        unitPrice: product.price,
        unitCost: product.cost,
        lineTotal: round2(product.price * quantity),
        createdAt,
      })
    })
    return sale
  }

  // Hoy: ventas variadas que alimentan caja, reportes y dashboard.
  buildSale(0, 0, 'cash')
  buildSale(1, 0, 'cash')
  buildSale(2, 0, 'yape')
  buildSale(3, 0, 'card')
  for (let index = 4; index < saleCount; index += 1) {
    const dayOffset = -1 - Math.floor(random() * 29)
    buildSale(index, dayOffset)
  }

  // Dos ventas anuladas de días anteriores para probar el filtro de anuladas.
  const voidable = sales.filter(sale => sale.localDate < shiftIsoDate(today, -3)).slice(0, 2)
  voidable.forEach((sale, index) => {
    sale.voidedAt = atLima(sale.localDate, index === 0 ? '20:15' : '19:40')
    sale.voidReason = index === 0 ? 'Producto devuelto' : 'Error de cobro'
  })

  // Caja: cierres de los últimos días y una caja abierta hoy.
  const cashByDate = new Map()
  const paymentById = new Map(payments.map(payment => [payment.id, payment]))
  for (const allocation of allocations) {
    const payment = paymentById.get(allocation.paymentId)
    if (!payment || payment.status === 'voided' || allocation.method !== 'cash') continue
    cashByDate.set(allocation.businessDate, round2((cashByDate.get(allocation.businessDate) ?? 0) + allocation.amount))
  }
  for (const sale of sales) {
    if (sale.voidedAt || sale.method !== 'cash') continue
    cashByDate.set(sale.localDate, round2((cashByDate.get(sale.localDate) ?? 0) + sale.total))
  }

  const cashSessions = []
  const cashExpenses = []
  const closedOffsets = [-5, -4, -3, -2, -1]
  const differences = [0, -2.5, 1.5, 0, -1]
  closedOffsets.forEach((offset, index) => {
    const businessDate = shiftIsoDate(today, offset)
    const openingFloat = 100
    const sessionId = seededId(PREFIX.cashSession, index + 1)
    const expenseDefs = offset === -3
      ? [{ description: 'Útiles de limpieza', amount: 35.5 }]
      : offset === -1
        ? [{ description: 'Movilidad para depósito', amount: 20 }]
        : []
    const expenseTotal = round2(expenseDefs.reduce((sum, expense) => sum + expense.amount, 0))
    const expectedCash = Math.max(0, round2(openingFloat + (cashByDate.get(businessDate) ?? 0) - expenseTotal))
    const countedCash = Math.max(0, round2(expectedCash + differences[index]))
    const difference = round2(countedCash - expectedCash)
    cashSessions.push({
      id: sessionId,
      businessDate,
      status: 'closed',
      openingFloat,
      expectedCash,
      countedCash,
      difference,
      notes: offset === -2 ? 'Cierre con capacitación de personal.' : null,
      openedAt: atLima(businessDate, '07:00'),
      closedAt: atLima(businessDate, '21:30'),
    })
    expenseDefs.forEach(expense => {
      cashExpenses.push({
        id: seededId(PREFIX.cashExpense, cashExpenses.length + 1),
        sessionId,
        description: expense.description,
        amount: expense.amount,
        createdAt: atLima(businessDate, '13:00'),
      })
    })
  })

  const todaySessionId = seededId(PREFIX.cashSession, cashSessions.length + 1)
  cashSessions.push({
    id: todaySessionId,
    businessDate: today,
    status: 'open',
    openingFloat: 150,
    expectedCash: 150,
    countedCash: null,
    difference: null,
    notes: 'Turno mañana · caja abierta para pruebas.',
    openedAt: atLima(today, '07:30'),
    closedAt: null,
  })
  cashExpenses.push({
    id: seededId(PREFIX.cashExpense, cashExpenses.length + 1),
    sessionId: todaySessionId,
    description: 'Compra de agua y hielo',
    amount: 18,
    createdAt: atLima(today, '09:15'),
  })

  // Check-ins de las últimas dos semanas para la gráfica de asistencia.
  const checkins = []
  const checkinKeys = new Set()
  function addCheckin(membership, localDate, time) {
    if (!membership || membership.status !== 'active') return
    if (localDate < membership.startsOn || localDate > membership.endsOn) return
    const key = `${membership.id}|${localDate}`
    if (checkinKeys.has(key)) return
    checkinKeys.add(key)
    checkins.push({
      id: seededId(PREFIX.checkin, checkins.length + 1),
      membershipId: membership.id,
      memberName: membership.member.name,
      localDate,
      checkedAt: atLima(localDate, time),
    })
  }

  for (let offset = -13; offset <= 0; offset += 1) {
    const localDate = shiftIsoDate(today, offset)
    const dayIndex = offset + 13
    Array.from(checkinParticipants).forEach((memberNumber, position) => {
      if ((position + dayIndex) % 3 !== 0) return
      addCheckin(membershipByMember.get(members[memberNumber - 1].id), localDate, position % 2 === 0 ? '07:20' : '18:10')
    })
  }
  // Aseguramos visitas recientes para los participantes que recién se inscribieron.
  const recentVisits = [
    [1, 0, '07:15'],
    [16, 0, '19:05'],
    [19, 0, '18:30'],
    [15, -1, '20:10'],
    [3, -1, '07:40'],
    [22, -1, '18:45'],
  ]
  for (const [memberNumber, offset, time] of recentVisits) {
    addCheckin(membershipByMember.get(members[memberNumber - 1].id), shiftIsoDate(today, offset), time)
  }

  // Clases y reservas.
  const classSessions = []
  const reservations = []
  classDefs.forEach((def, index) => {
    const localDate = shiftIsoDate(today, def.offset)
    classSessions.push({
      id: seededId(PREFIX.classSession, index + 1),
      localDate,
      name: def.name,
      coach: def.coach,
      startsAt: atLima(localDate, def.time),
      durationMinutes: def.durationMinutes,
      capacity: def.capacity,
      category: def.category,
      createdAt: atLima(shiftIsoDate(today, -14), '12:00'),
    })
    const session = classSessions[classSessions.length - 1]
    def.attendees.forEach((memberNumber, attendeeIndex) => {
      const member = members[memberNumber - 1]
      reservations.push({
        id: seededId(PREFIX.reservation, reservations.length + 1),
        sessionId: session.id,
        memberId: member.id,
        memberName: member.name,
        status: def.offset < 0 ? 'attended' : 'booked',
        createdAt: atLima(shiftIsoDate(localDate, -2), attendeeIndex % 2 === 0 ? '10:20' : '18:35'),
      })
    })
  })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await cleanup(gym.id, client)

    for (const plan of plans) {
      await client.query(
        `insert into membership_plans
          (id, "gymId", "userId", name, description, price, duration_days, class_credits, is_active, "createdAt", "updatedAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          plan.id, gym.id, gym.userId, plan.name, plan.description, plan.price,
          plan.durationDays, plan.classCredits, plan.isActive ?? true,
          atLima(shiftIsoDate(today, -200), '10:00'), atLima(shiftIsoDate(today, -10), '10:00'),
        ],
      )
    }

    for (const member of members) {
      await client.query(
        `insert into gym_members
          (id, "gymId", "userId", name, "documentNumber", phone, birth_date, email, status, "createdAt", "updatedAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          member.id, gym.id, gym.userId, member.name, member.document, member.phone,
          member.birthDate, member.email, member.status,
          atLima(shiftIsoDate(today, member.joined), '11:00'), atLima(shiftIsoDate(today, -1), '11:00'),
        ],
      )
    }

    for (const membership of memberships) {
      await client.query(
        `insert into member_memberships
          (id, "gymId", "userId", "memberId", "member_name", "plan_id", starts_on, ends_on, status,
           paused_on, paused_until, "canceledAt", cancel_reason, "createdAt", "updatedAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          membership.id, gym.id, gym.userId, membership.member.id, membership.member.name,
          membership.plan.id, membership.startsOn, membership.endsOn, membership.status,
          membership.pausedOn, membership.pausedUntil, membership.canceledAt,
          membership.status === 'cancelled' ? 'Cambio de ciudad' : null,
          atLima(membership.startsOn, '09:45'), atLima(shiftIsoDate(today, -1), '12:00'),
        ],
      )
    }

    for (const payment of payments) {
      await client.query(
        `insert into payments
          (id, "gymId", "userId", "memberName", description, amount, "amountPaid", currency, method, status,
           "dueDate", "paidAt", reference, "memberId", "planId", "startsOn", "membershipId",
           "voidedAt", "voidReason", "updatedAt", "createdAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
        [
          payment.id, gym.id, gym.userId, payment.memberName, payment.description, payment.amount,
          payment.amountPaid, 'PEN', payment.method, payment.status, payment.dueDate, payment.paidAt,
          payment.reference, payment.memberId, payment.planId, payment.startsOn, payment.membershipId,
          payment.voidedAt, payment.voidReason, payment.voidedAt ?? payment.paidAt ?? payment.createdAt,
          payment.createdAt,
        ],
      )
    }

    for (const allocation of allocations) {
      await client.query(
        `insert into payment_allocations
          (id, "gymId", "paymentId", amount, method, note, "createdByUserId", "createdAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          allocation.id, gym.id, allocation.paymentId, allocation.amount, allocation.method,
          allocation.note, gym.userId, allocation.createdAt,
        ],
      )
    }

    for (const product of products) {
      await client.query(
        `insert into products
          (id, "gymId", name, sku, category, price, cost, stock, "minStock", "isActive",
           "createdByUserId", "createdAt", "updatedAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          product.id, gym.id, product.name, product.sku, product.category, product.price,
          product.cost, product.stock, product.minStock, product.isActive,
          gym.userId, product.createdAt, atLima(shiftIsoDate(today, -1), '10:00'),
        ],
      )
    }

    for (const sale of sales) {
      await client.query(
        `insert into product_sales
          (id, "gymId", "memberId", "memberName", total, "costTotal", method, "createdByUserId",
           "voidedAt", "voidReason", "createdAt", "updatedAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          sale.id, gym.id, sale.memberId, sale.memberName, sale.total, sale.costTotal,
          sale.method, gym.userId, sale.voidedAt, sale.voidReason, sale.createdAt,
          sale.voidedAt ?? sale.createdAt,
        ],
      )
    }

    for (const item of saleItems) {
      await client.query(
        `insert into product_sale_items
          (id, "gymId", "saleId", "productId", name, quantity, "unitPrice", "unitCost", "lineTotal", "createdAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          item.id, gym.id, item.saleId, item.product.id, item.product.name, item.quantity,
          item.unitPrice, item.unitCost, item.lineTotal, item.createdAt,
        ],
      )
    }

    for (const session of cashSessions) {
      await client.query(
        `insert into cash_sessions
          (id, "gymId", "businessDate", status, "openingFloat", "expectedCash", "countedCash", difference,
           notes, "openedByUserId", "closedByUserId", "openedAt", "closedAt", "createdAt", "updatedAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          session.id, gym.id, session.businessDate, session.status, session.openingFloat,
          session.expectedCash, session.countedCash, session.difference, session.notes, gym.userId,
          session.closedAt ? gym.userId : null, session.openedAt, session.closedAt,
          session.openedAt, session.closedAt ?? session.openedAt,
        ],
      )
    }

    for (const expense of cashExpenses) {
      await client.query(
        `insert into cash_expenses
          (id, "gymId", "sessionId", description, amount, "createdByUserId", "createdAt")
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [expense.id, gym.id, expense.sessionId, expense.description, expense.amount, gym.userId, expense.createdAt],
      )
    }

    for (const session of classSessions) {
      await client.query(
        `insert into class_sessions
          (id, "gymId", "userId", name, coach, "startsAt", "durationMinutes", capacity, category, "createdAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          session.id, gym.id, gym.userId, session.name, session.coach, session.startsAt,
          session.durationMinutes, session.capacity, session.category, session.createdAt,
        ],
      )
    }

    for (const reservation of reservations) {
      await client.query(
        `insert into class_reservations
          (id, "gymId", "userId", "sessionId", member_id, "memberName", status, "createdAt")
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          reservation.id, gym.id, gym.userId, reservation.sessionId, reservation.memberId,
          reservation.memberName, reservation.status, reservation.createdAt,
        ],
      )
    }

    for (const checkin of checkins) {
      await client.query(
        `insert into checkin_records
          (id, "gymId", "userId", "membershipId", "memberName", "checkedAt", "localDate")
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          checkin.id, gym.id, gym.userId, checkin.membershipId, checkin.memberName,
          checkin.checkedAt, checkin.localDate,
        ],
      )
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  console.log(`Fecha de referencia (${gym.timezone ?? 'America/Lima'}): ${today}`)
  console.log(`  Planes: ${plans.length}`)
  console.log(`  Socios: ${members.length}`)
  console.log(`  Membresías: ${memberships.length}`)
  console.log(`  Cobros: ${payments.length} · abonos: ${allocations.length}`)
  console.log(`  Productos: ${products.length}`)
  console.log(`  Ventas: ${sales.length} (${voidable.length} anuladas)`)
  console.log(`  Cajas: ${cashSessions.length} · egresos: ${cashExpenses.length}`)
  console.log(`  Clases: ${classSessions.length} · reservas: ${reservations.length}`)
  console.log(`  Check-ins: ${checkins.length}`)
  console.log('Listo. Abre /resumen, /socios, /planes, /finanzas e /inventario con la cuenta demo.')
}

async function cleanup(gymId, client = pool) {
  const tables = [
    ['checkin_records', PREFIX.checkin],
    ['class_reservations', PREFIX.reservation],
    ['class_sessions', PREFIX.classSession],
    ['product_sale_items', PREFIX.saleItem],
    ['product_sales', PREFIX.sale],
    ['products', PREFIX.product],
    ['cash_expenses', PREFIX.cashExpense],
    ['cash_sessions', PREFIX.cashSession],
    ['payment_allocations', PREFIX.allocation],
    ['payments', PREFIX.payment],
    ['member_memberships', PREFIX.membership],
    ['gym_members', PREFIX.member],
    ['membership_plans', PREFIX.plan],
  ]
  for (const [table, prefix] of tables) {
    await client.query(`delete from "${table}" where "gymId" = $1 and id like $2`, [gymId, `${prefix}-%`])
  }
}

main()
  .catch((error) => {
    console.error('FAIL:', error instanceof Error ? error.stack : error)
    process.exitCode = 1
  })
  .finally(() => pool.end())
