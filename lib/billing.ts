/**
 * Catálogo y reglas de facturación del SaaS.
 *
 * Es un módulo puro para poder usarlo en Server Actions, componentes cliente
 * y pruebas. Los precios están en soles peruanos porque es el mercado inicial
 * de Pulso; la pasarela de pago se integrará más adelante.
 */

export type SaasPlanId = 'esencial' | 'impulso' | 'estudio'
export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'canceled'
export type BillingInvoiceStatus = 'pending' | 'paid' | 'void' | 'refunded'
export type BillingGateLevel = 'ok' | 'warning' | 'grace' | 'restricted'

export type BillingGate = {
  level: BillingGateLevel
  daysLeft: number
  dueDate: string | null
  title: string
  message: string
}

export type SaasPlan = {
  id: SaasPlanId
  name: string
  tagline: string
  price: number
  currency: 'PEN'
  limits: { members: number; staff: number }
  features: string[]
  recommended: boolean
}

export const BILLING_TRIAL_DAYS = 14
export const BILLING_PERIOD_DAYS = 30
export const BILLING_GRACE_DAYS = 5
export const BILLING_WARNING_DAYS = 3
export const DEFAULT_SAAS_PLAN_ID: SaasPlanId = 'impulso'

export const SAAS_PLANS: SaasPlan[] = [
  {
    id: 'esencial',
    name: 'Esencial',
    tagline: 'Para empezar a ordenar la operación.',
    price: 79,
    currency: 'PEN',
    limits: { members: 120, staff: 3 },
    features: [
      'Hasta 120 socios registrados',
      '3 cuentas de equipo',
      'Membresías, cobros y finanzas',
      'Portal del socio con QR',
      'Recordatorios por WhatsApp',
    ],
    recommended: false,
  },
  {
    id: 'impulso',
    name: 'Impulso',
    tagline: 'El plan para gimnasios en crecimiento.',
    price: 149,
    currency: 'PEN',
    limits: { members: 350, staff: 8 },
    features: [
      'Hasta 350 socios registrados',
      '8 cuentas de equipo',
      'Todo lo de Esencial',
      'Clases, reservas y lista de espera',
      'Comunicaciones segmentadas',
      'Reportes de asistencia',
    ],
    recommended: true,
  },
  {
    id: 'estudio',
    name: 'Estudio',
    tagline: 'Para operaciones grandes y multiservicio.',
    price: 249,
    currency: 'PEN',
    limits: { members: 1000, staff: 20 },
    features: [
      'Hasta 1,000 socios registrados',
      '20 cuentas de equipo',
      'Todo lo de Impulso',
      'Límites ampliados para tu operación',
      'Acceso anticipado a nuevas funciones',
      'Acompañamiento en la migración',
    ],
    recommended: false,
  },
]

const planIds = new Set<string>(SAAS_PLANS.map(plan => plan.id))

export function isSaasPlanId(value: unknown): value is SaasPlanId {
  return typeof value === 'string' && planIds.has(value)
}

export function getSaasPlan(value: unknown): SaasPlan {
  return SAAS_PLANS.find(plan => plan.id === value)
    ?? SAAS_PLANS.find(plan => plan.id === DEFAULT_SAAS_PLAN_ID)
    ?? SAAS_PLANS[0]
}

export type BillingSubscriptionLike = {
  planId: string
  status: BillingStatus
  trialEndsAt: Date | string | null
  currentPeriodStart: Date | string | null
  currentPeriodEnd: Date | string | null
}

function asDate(value: Date | string | null | undefined) {
  if (!value) return null
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // Las fechas de calendario se guardan sin hora. Interpretarlas al mediodía
    // UTC evita que en Lima el día se desplace al anterior.
    const calendarDate = new Date(`${value}T12:00:00Z`)
    return Number.isNaN(calendarDate.getTime()) ? null : calendarDate
  }
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * El estado guardado puede quedar desactualizado hasta la siguiente visita.
 * La fecha manda: una prueba vencida o un período terminado pasan a `past_due`.
 */
export function effectiveBillingStatus(
  subscription: Pick<BillingSubscriptionLike, 'status' | 'trialEndsAt' | 'currentPeriodEnd'>,
  now = new Date(),
): BillingStatus {
  if (subscription.status === 'canceled') return 'canceled'
  if (subscription.status === 'trialing' && asDate(subscription.trialEndsAt) && asDate(subscription.trialEndsAt)!.getTime() <= now.getTime()) {
    return 'past_due'
  }
  if (subscription.status === 'active' && asDate(subscription.currentPeriodEnd) && asDate(subscription.currentPeriodEnd)!.getTime() <= now.getTime()) {
    return 'past_due'
  }
  return subscription.status
}

/** Fecha relevante para el próximo cobro o fin de prueba. */
export function billingDeadline(subscription: BillingSubscriptionLike, status: BillingStatus) {
  if (status === 'trialing') return asDate(subscription.trialEndsAt)
  if (status === 'active') return asDate(subscription.currentPeriodEnd)
  return null
}

export function billingDaysLeft(
  subscription: BillingSubscriptionLike,
  status: BillingStatus,
  now = new Date(),
) {
  const deadline = billingDeadline(subscription, status)
  if (!deadline) return 0
  return Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / 86_400_000))
}

export function usagePercent(used: number, limit: number) {
  if (limit <= 0) return 100
  return Math.min(100, Math.round((used / limit) * 100))
}

export function formatPlanPrice(amount: number, currency = 'PEN') {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(amount)
}

export function billingStatusLabel(status: BillingStatus) {
  if (status === 'trialing') return 'Prueba gratuita'
  if (status === 'active') return 'Activa'
  if (status === 'past_due') return 'Pago pendiente'
  return 'Cancelada'
}

export function billingInvoiceStatusLabel(status: BillingInvoiceStatus) {
  if (status === 'paid') return 'Pagada'
  if (status === 'void') return 'Anulada'
  if (status === 'refunded') return 'Reembolsada'
  return 'Pendiente'
}

function limaDayStart(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
  return new Date(`${parts}T00:00:00-05:00`)
}

function calendarDaysUntil(target: Date, now: Date) {
  return Math.ceil((limaDayStart(target).getTime() - limaDayStart(now).getTime()) / 86_400_000)
}

function addCalendarDays(date: Date, days: number) {
  const next = new Date(date)
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

/**
 * Traduce el estado de la suscripción a una situación comprensible para el
 * gimnasio: al día, aviso previo, período de gracia o acceso restringido.
 * El bloqueo es gradual: primero se avisa y se limita el crecimiento, nunca se
 * borran datos ni se corta el acceso de golpe.
 */
export function billingGate(
  input: {
    status: BillingStatus
    deadline?: Date | string | null
    dueDate?: Date | string | null
  },
  now = new Date(),
): BillingGate {
  if (input.status === 'canceled') {
    return {
      level: 'restricted',
      daysLeft: 0,
      dueDate: null,
      title: 'Suscripción cancelada',
      message: 'Reactiva un plan desde esta página para volver a operar con normalidad.',
    }
  }

  if (input.status === 'past_due') {
    const due = asDate(input.dueDate)
    if (!due) {
      return {
        level: 'restricted',
        daysLeft: 0,
        dueDate: null,
        title: 'Pago pendiente',
        message: 'Tu período terminó. Regulariza el pago para seguir sumando socios y cuentas de equipo.',
      }
    }
    const graceEnds = addCalendarDays(limaDayStart(due), BILLING_GRACE_DAYS)
    const daysLeft = Math.max(0, calendarDaysUntil(graceEnds, now))
    const dueDate = due.toISOString()
    if (daysLeft > 0) {
      return {
        level: 'grace',
        daysLeft,
        dueDate,
        title: 'Pago pendiente',
        message: `Tienes ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'} de gracia para regularizar el pago. Después de ese plazo se bloquean nuevas altas y funciones de crecimiento.`,
      }
    }
    return {
      level: 'restricted',
      daysLeft: 0,
      dueDate,
      title: 'Período de gracia terminado',
      message: 'Regulariza el pago para volver a operar con normalidad. Puedes exportar tus datos antes de hacer cambios.',
    }
  }

  const deadline = asDate(input.deadline)
  const daysLeft = deadline ? Math.max(0, calendarDaysUntil(deadline, now)) : 0
  if (daysLeft <= BILLING_WARNING_DAYS) {
    return {
      level: 'warning',
      daysLeft,
      dueDate: deadline?.toISOString() ?? null,
      title: input.status === 'trialing' ? 'Tu prueba está por terminar' : 'Tu plan está por renovarse',
      message: input.status === 'trialing'
        ? `Te quedan ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'} de prueba. Elige un plan y activa tu suscripción para no interrumpir la operación.`
        : `Tu período actual termina en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}. Renueva con anticipación para evitar cortes.`,
    }
  }

  return {
    level: 'ok',
    daysLeft,
    dueDate: deadline?.toISOString() ?? null,
    title: 'Suscripción al día',
    message: '',
  }
}

/**
 * La confirmación manual es un respaldo administrativo. Con pasarela conectada
 * sólo los correos de operación de Pulso pueden usarla; sin pasarela sigue
 * disponible para el modo piloto. `BILLING_ALLOW_MANUAL_CONFIRMATION=true`
 * habilita explícitamente el modo piloto sólo en entornos no productivos.
 */
export function manualConfirmationAllowed(
  email: string,
  env: Record<string, string | undefined> = process.env,
) {
  const isProduction = env.NODE_ENV === 'production' || env.PULSO_ENV === 'production'
  const allowlist = (env.PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)

  // En producción se falla cerrado: sin allowlist explícita, nunca se permite.
  if (isProduction) {
    if (allowlist.length === 0) return false
    return allowlist.includes(email.trim().toLowerCase())
  }

  if (env.BILLING_ALLOW_MANUAL_CONFIRMATION === 'true') return true
  if (allowlist.length > 0) return allowlist.includes(email.trim().toLowerCase())

  const culqiReady = Boolean(env.CULQI_SECRET_KEY && env.CULQI_PUBLIC_KEY)
  return !env.MERCADOPAGO_ACCESS_TOKEN && !culqiReady
}
