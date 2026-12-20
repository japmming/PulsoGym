import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ASSIGNABLE_PERMISSIONS,
  PERMISSIONS,
  STAFF_DEFAULT_PERMISSIONS,
  hasPermission,
  normalizePermissionOverrides,
  resolvePermissions,
  roleLabel,
} from '../lib/permissions.ts'

test('el administrador siempre tiene todos los permisos', () => {
  assert.deepEqual(resolvePermissions('gym_admin'), [...PERMISSIONS])
  assert.deepEqual(resolvePermissions('gym_admin', ['members.view']), [...PERMISSIONS])
})

test('el staff usa accesos operativos por defecto y nunca administra el SaaS', () => {
  const permissions = resolvePermissions('staff')
  assert.deepEqual(permissions, [...new Set(STAFF_DEFAULT_PERMISSIONS)])
  assert.equal(hasPermission(permissions, 'members.manage'), true)
  assert.equal(hasPermission(permissions, 'checkins.operate'), true)
  assert.equal(hasPermission(permissions, 'finance.view'), false)
  assert.equal(hasPermission(permissions, 'team.manage'), false)
  assert.equal(hasPermission(permissions, 'settings.manage'), false)
  assert.equal(hasPermission(permissions, 'plans.manage'), false)
})

test('los overrides permiten delegar finanzas sin perder el acceso base', () => {
  const permissions = resolvePermissions('staff', ['finance.view', 'members.view'])
  assert.deepEqual(new Set(permissions), new Set(['dashboard.view', 'finance.view', 'members.view']))
  assert.equal(hasPermission(permissions, 'finance.manage'), false)
})

test('los overrides inválidos o vacíos son seguros', () => {
  assert.equal(normalizePermissionOverrides('todo'), null)
  assert.deepEqual(normalizePermissionOverrides(['members.view', 'inventado', 'members.view']), ['members.view'])
  assert.deepEqual(resolvePermissions('staff', []), ['dashboard.view'])
  assert.deepEqual(resolvePermissions('member'), [])
})

test('los permisos de gestión incluyen el acceso de lectura necesario', () => {
  const permissions = resolvePermissions('staff', ['finance.manage'])
  assert.equal(hasPermission(permissions, 'finance.manage'), true)
  assert.equal(hasPermission(permissions, 'finance.view'), true)
  assert.equal(hasPermission(permissions, 'members.view'), false)
})

test('la gestión de equipo nunca se delega al staff', () => {
  const permissions = resolvePermissions('staff', ['team.manage'])
  assert.equal(hasPermission(permissions, 'team.manage'), false)
  assert.equal(ASSIGNABLE_PERMISSIONS.includes('team.manage'), false)
  assert.equal(ASSIGNABLE_PERMISSIONS.includes('dashboard.view'), false)
})

test('las etiquetas de rol son legibles para la interfaz', () => {
  assert.equal(roleLabel('gym_admin'), 'Administrador')
  assert.equal(roleLabel('staff'), 'Equipo')
  assert.equal(roleLabel('member'), 'Socio')
})
