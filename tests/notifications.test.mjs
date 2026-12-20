import test from 'node:test'
import assert from 'node:assert/strict'
import { buildNotifications, countByCategory } from '../lib/notifications.ts'

const data = {
  gymName: 'Mega Wolf',
  endingSoon: [
    { id: 'c1', memberId: 'm4', memberName: 'Luis Vargas', phone: '+51 987 777 888', planName: 'Pase Total', endsOn: '2026-11-26', daysLeft: 2 },
    { id: 'c2', memberId: 'm9', memberName: 'Nora León', phone: null, planName: 'Pase Total', endsOn: '2026-11-29', daysLeft: 5 },
  ],
  classReminders: [],
  inactive: [
    { id: 'm3', memberName: 'María Solís', phone: '+51 987 555 666', lastVisit: null },
  ],
  withoutMembership: [
    { id: 'm1', memberName: 'Carla Reyes', phone: '+51 987 111 222', planName: 'Pase Total', endsOn: '2026-10-10', daysSinceEnd: 45 },
    { id: 'm2', memberName: 'Diego Morales', phone: '+51 987 333 444', planName: 'Pase Total', endsOn: '2026-09-10', daysSinceEnd: 75 },
  ],
  birthdays: [
    { id: 'm5', memberName: 'Sofía Rojas', phone: '+51 987 999 000', birthdayOn: '2026-11-24', daysUntil: 0 },
  ],
}

test('las alertas cubren los cuatro casos y priorizan los críticos', () => {
  const notifications = buildNotifications(data)
  assert.equal(notifications.length, 6)
  assert.deepEqual(new Set(notifications.map(item => item.category)), new Set([
    'sin-membresia', 'por-vencer', 'sin-accesos', 'cumpleanos',
  ]))
  assert.deepEqual(notifications.slice(0, 2).map(item => item.memberName), ['Diego Morales', 'Luis Vargas'])
  assert.equal(notifications[0].severity, 'critical')
  assert.match(notifications[0].detail, /más de 2 meses/)
  assert.match(notifications.find(item => item.memberName === 'Carla Reyes').detail, /más de 1 mes/)
  assert.match(notifications.find(item => item.memberName === 'Luis Vargas').detail, /vence en 2 días/)
  assert.match(notifications.find(item => item.memberName === 'Sofía Rojas').detail, /Cumple años hoy/)
})

test('los ids son estables para marcar alertas como leídas', () => {
  const first = buildNotifications(data)
  const second = buildNotifications(data)
  assert.deepEqual(first.map(item => item.id), second.map(item => item.id))
  assert.equal(first[0].id, 'sin-membresia:m2:2026-09-10')
})

test('el resumen por categoría y los datos vacíos son seguros', () => {
  const notifications = buildNotifications(data)
  assert.deepEqual(countByCategory(notifications), {
    'sin-membresia': 2, 'sin-accesos': 1, 'por-vencer': 2, cumpleanos: 1,
  })
  assert.deepEqual(buildNotifications({ ...data, endingSoon: [], inactive: [], withoutMembership: [], birthdays: [] }), [])
  assert.deepEqual(countByCategory([]), {
    'sin-membresia': 0, 'sin-accesos': 0, 'por-vencer': 0, cumpleanos: 0,
  })
})
