/**
 * Modelo de acceso por rol para el panel de gestión del gimnasio.
 *
 * - `gym_admin` siempre tiene todos los permisos.
 * - `staff` parte de un conjunto operativo seguro y el administrador puede
 *   ajustar sus accesos por módulo desde la sección Equipo.
 *
 * Este archivo es puro (sin dependencias de servidor) para poder usarlo tanto
 * en Server Actions como en componentes cliente y pruebas.
 */

export const PERMISSIONS = [
  'dashboard.view',
  'members.view',
  'members.manage',
  'memberships.view',
  'memberships.manage',
  'plans.manage',
  'classes.view',
  'classes.manage',
  'checkins.operate',
  'finance.view',
  'finance.manage',
  'products.view',
  'products.manage',
  'communications.view',
  'settings.manage',
  'team.manage',
] as const

export type Permission = (typeof PERMISSIONS)[number]
export type GymRole = 'gym_admin' | 'staff' | 'member'

export type PermissionMeta = {
  label: string
  description: string
  group: string
}

export const PERMISSION_META: Record<Permission, PermissionMeta> = {
  'dashboard.view': {
    label: 'Ver resumen',
    description: 'Acceso al panel con métricas y actividad del gimnasio.',
    group: 'General',
  },
  'members.view': {
    label: 'Ver socios',
    description: 'Consultar perfiles, membresías y última visita.',
    group: 'Socios',
  },
  'members.manage': {
    label: 'Gestionar socios',
    description: 'Registrar, editar y activar o desactivar socios.',
    group: 'Socios',
  },
  'memberships.view': {
    label: 'Ver membresías',
    description: 'Consultar planes y membresías asignadas.',
    group: 'Membresías',
  },
  'memberships.manage': {
    label: 'Asignar membresías',
    description: 'Asignar planes y renovar membresías de socios.',
    group: 'Membresías',
  },
  'plans.manage': {
    label: 'Administrar planes',
    description: 'Crear, cambiar precios y pausar planes del gimnasio.',
    group: 'Membresías',
  },
  'classes.view': {
    label: 'Ver clases',
    description: 'Consultar el calendario y las reservas.',
    group: 'Clases',
  },
  'classes.manage': {
    label: 'Gestionar clases',
    description: 'Crear clases, reservar y marcar asistencia.',
    group: 'Clases',
  },
  'checkins.operate': {
    label: 'Operar recepción',
    description: 'Registrar entradas y validar pases QR.',
    group: 'Recepción',
  },
  'finance.view': {
    label: 'Ver finanzas',
    description: 'Consultar ingresos, cobros pendientes y movimientos.',
    group: 'Finanzas',
  },
  'finance.manage': {
    label: 'Gestionar cobros',
    description: 'Registrar pagos y marcar deudas como cobradas.',
    group: 'Finanzas',
  },
  'products.view': {
    label: 'Ver inventario',
    description: 'Consultar productos, stock, ventas y reportes de tienda.',
    group: 'Inventario',
  },
  'products.manage': {
    label: 'Gestionar inventario',
    description: 'Crear productos, ajustar stock y registrar ventas.',
    group: 'Inventario',
  },
  'communications.view': {
    label: 'Ver comunicaciones',
    description: 'Acceder a segmentos y mensajes para socios.',
    group: 'Comunicaciones',
  },
  'settings.manage': {
    label: 'Configurar gimnasio',
    description: 'Editar datos, moneda, horarios y zona horaria.',
    group: 'Configuración',
  },
  'team.manage': {
    label: 'Administrar equipo',
    description: 'Invitar, desactivar y definir accesos del equipo.',
    group: 'Configuración',
  },
}

/** Permisos que siempre acompanan a un miembro del equipo. */
const BASE_STAFF_PERMISSIONS: Permission[] = ['dashboard.view']

/** Accesos operativos por defecto de un miembro del equipo (staff). */
export const STAFF_DEFAULT_PERMISSIONS: Permission[] = [
  ...BASE_STAFF_PERMISSIONS,
  'members.view',
  'members.manage',
  'memberships.view',
  'memberships.manage',
  'classes.view',
  'classes.manage',
  'checkins.operate',
  'products.view',
  'products.manage',
  'communications.view',
]

/**
 * Permisos que sólo puede tener un administrador. La gestión de equipo no se
 * delega: un miembro del equipo podría promover cómplices y quitar al dueño.
 */
export const ADMIN_ONLY_PERMISSIONS: Permission[] = ['team.manage']

/** Permisos que se pueden activar o desactivar desde la UI de equipo. */
export const ASSIGNABLE_PERMISSIONS: Permission[] = PERMISSIONS.filter(
  permission => permission !== 'dashboard.view' && !ADMIN_ONLY_PERMISSIONS.includes(permission),
)

/**
 * Accesos que acompañan a un permiso de gestión. Evita configuraciones donde
 * alguien puede cobrar pero no ver finanzas, o asignar planes sin verlos.
 */
const IMPLIED_PERMISSIONS: Partial<Record<Permission, Permission[]>> = {
  'members.manage': ['members.view'],
  'memberships.manage': ['memberships.view'],
  'plans.manage': ['memberships.view'],
  'classes.manage': ['classes.view'],
  'finance.manage': ['finance.view'],
  'products.manage': ['products.view'],
}

function expandImplied(permissions: Iterable<Permission>): Permission[] {
  const result = new Set<Permission>(permissions)
  for (const permission of [...result]) {
    for (const implied of IMPLIED_PERMISSIONS[permission] ?? []) result.add(implied)
  }
  return [...result]
}

const permissionSet = new Set<string>(PERMISSIONS)

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && permissionSet.has(value)
}

/**
 * Convierte datos persistidos (jsonb) en una lista segura de permisos.
 * Devuelve `null` cuando no hay una configuración explícita para usar los
 * valores por defecto del rol.
 */
export function normalizePermissionOverrides(value: unknown): Permission[] | null {
  if (!Array.isArray(value)) return null
  const unique = [...new Set(value.filter(isPermission))]
  return unique
}

/**
 * Resuelve los permisos efectivos de un rol.
 * - Administradores: acceso total, sin importar overrides.
 * - Staff: base + overrides (si existen) o defaults.
 * - Socios: sin acceso al panel.
 */
export function resolvePermissions(role: GymRole, overrides?: unknown): Permission[] {
  if (role === 'gym_admin') return [...PERMISSIONS]
  if (role !== 'staff') return []

  const normalized = normalizePermissionOverrides(overrides)
  const selected = (normalized ?? STAFF_DEFAULT_PERMISSIONS)
    .filter(permission => !ADMIN_ONLY_PERMISSIONS.includes(permission))
  return expandImplied([...BASE_STAFF_PERMISSIONS, ...selected])
}

export function hasPermission(
  permissions: readonly string[] | undefined,
  permission: Permission,
): boolean {
  return Boolean(permissions?.includes(permission))
}

export function canAny(
  permissions: readonly string[] | undefined,
  required: readonly Permission[],
): boolean {
  return required.some(permission => hasPermission(permissions, permission))
}

/** Etiqueta legible del rol para la interfaz. */
export function roleLabel(role: GymRole): string {
  if (role === 'gym_admin') return 'Administrador'
  if (role === 'staff') return 'Equipo'
  return 'Socio'
}
