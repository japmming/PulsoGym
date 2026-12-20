import test from 'node:test'
import assert from 'node:assert/strict'
import {
  daysBetweenIsoDates,
  formatPortalCode,
  membershipPortalStatus,
  membershipProgress,
  normalizePortalCode,
  safeInternalPath,
} from '../lib/portal.ts'

test('los códigos del portal se normalizan aunque se peguen con espacios o guiones', () => {
  assert.equal(normalizePortalCode('abcd-efgh-jkmn'), 'ABCDEFGHJKMN')
  assert.equal(normalizePortalCode(' ABCD EFGH JKMN '), 'ABCDEFGHJKMN')
  assert.equal(normalizePortalCode('abcdefghjkmn'), 'ABCDEFGHJKMN')
})

test('los códigos del portal rechazan longitudes y caracteres ambiguos', () => {
  assert.equal(normalizePortalCode('ABCD-EFGH-JKM'), null)
  assert.equal(normalizePortalCode('ABCD-EFGH-JKMN-EXTRA'), null)
  assert.equal(normalizePortalCode('ABCD-EFGH-JKM0'), null)
  assert.equal(normalizePortalCode('ABCD-EFGH-JKMI'), null)
  assert.equal(normalizePortalCode('ABCD-EFGH-JKMÑ'), null)
  assert.equal(normalizePortalCode(123456789012), null)
})

test('el código se presenta en bloques de cuatro', () => {
  assert.equal(formatPortalCode('ABCDEFGHJKMN'), 'ABCD-EFGH-JKMN')
})

test('el estado del portal prioriza fechas y estado persistido', () => {
  const today = '2026-12-03'
  assert.equal(membershipPortalStatus({ startsOn: '2026-11-01', endsOn: '2026-12-31', status: 'active' }, today), 'active')
  assert.equal(membershipPortalStatus({ startsOn: '2026-12-10', endsOn: '2027-01-09', status: 'active' }, today), 'upcoming')
  assert.equal(membershipPortalStatus({ startsOn: '2026-10-01', endsOn: '2026-11-30', status: 'active' }, today), 'expired')
  assert.equal(membershipPortalStatus({ startsOn: '2026-11-01', endsOn: '2026-12-31', status: 'paused' }, today), 'paused')
  assert.equal(membershipPortalStatus({ startsOn: '2026-11-01', endsOn: '2026-12-31', status: 'cancelled' }, today), 'cancelled')
})

test('la progresión de la membresía queda acotada entre 0 y 100', () => {
  assert.equal(daysBetweenIsoDates('2026-12-01', '2026-12-31'), 30)
  assert.equal(membershipProgress('2026-12-01', '2026-12-31', '2026-11-20'), 0)
  assert.equal(membershipProgress('2026-12-01', '2026-12-31', '2026-12-16'), 50)
  assert.equal(membershipProgress('2026-12-01', '2026-12-31', '2027-01-20'), 100)
  assert.equal(membershipProgress('2026-12-01', '2026-12-01', '2026-12-01'), 100)
})

test('las redirecciones del portal sólo aceptan rutas internas seguras', () => {
  assert.equal(safeInternalPath('/portal/activar?codigo=ABCDEFGHJKMN'), '/portal/activar?codigo=ABCDEFGHJKMN')
  assert.equal(safeInternalPath('/portal'), '/portal')
  assert.equal(safeInternalPath('https://evil.example'), '/')
  assert.equal(safeInternalPath('//evil.example'), '/')
  assert.equal(safeInternalPath('/\\evil.example'), '/')
  assert.equal(safeInternalPath('/sign-in?next=/'), '/')
  assert.equal(safeInternalPath('/api/health'), '/')
  assert.equal(safeInternalPath(undefined), '/')
  assert.equal(safeInternalPath('portal'), '/')
})
