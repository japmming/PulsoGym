import test from 'node:test'
import assert from 'node:assert/strict'
import { segmentItems, sliceCommunicationRecipients } from '../lib/communication-table.ts'

const data = {
  gymName: 'My GymPro',
  endingSoon: [
    { id: 'm1', memberName: 'Ana Pérez', phone: '987654321', planName: 'Mensual', endsOn: '2026-12-28', daysLeft: 3 },
    { id: 'm2', memberName: 'Beto Ruiz', phone: '912345678', planName: 'Mensual', endsOn: '2026-12-26', daysLeft: 1 },
  ],
  inactive: [
    { id: 'm3', memberName: 'Celia Vargas', phone: '966112233', lastVisit: null },
  ],
  withoutMembership: [],
  classReminders: [],
  birthdays: [],
}

test('los segmentos de comunicaciones seleccionan su lista correspondiente', () => {
  assert.equal(segmentItems(data, 'Vencimientos'), data.endingSoon)
  assert.equal(segmentItems(data, 'Sin acceso'), data.inactive)
  assert.equal(segmentItems(data, undefined), data.endingSoon)
})

test('el listado filtra por nombre o teléfono y ordena por urgencia', () => {
  const result = sliceCommunicationRecipients(data, { segment: 'Vencimientos', sort: 'urgency', direction: 'asc', search: '' })
  assert.deepEqual(result.items.map(item => item.id), ['m2', 'm1'])
  assert.equal(result.total, 2)
  assert.equal(result.pageCount, 1)

  const byPhone = sliceCommunicationRecipients(data, { segment: 'Vencimientos', search: '987654' })
  assert.deepEqual(byPhone.items.map(item => item.id), ['m1'])

  const byNameSearch = sliceCommunicationRecipients(data, { segment: 'Vencimientos', search: 'BETO' })
  assert.deepEqual(byNameSearch.items.map(item => item.id), ['m2'])
})

test('la paginación y el orden por nombre se aplican sin viajes al servidor', () => {
  const byName = sliceCommunicationRecipients(data, { segment: 'Vencimientos', sort: 'name', direction: 'asc', pageSize: 10 })
  assert.deepEqual(byName.items.map(item => item.id), ['m1', 'm2'])

  const clamped = sliceCommunicationRecipients(data, { segment: 'Vencimientos', sort: 'urgency', page: 2, pageSize: 10 })
  assert.equal(clamped.items.length, 2)
  assert.equal(clamped.page, 1)

  const many = {
    ...data,
    endingSoon: Array.from({ length: 12 }, (_, i) => ({
      id: `m${i}`,
      memberName: `Socio ${String(i).padStart(2, '0')}`,
      phone: null,
      planName: 'Mensual',
      endsOn: '2026-12-28',
      daysLeft: i + 1,
    })),
  }
  const paged = sliceCommunicationRecipients(many, { segment: 'Vencimientos', sort: 'urgency', page: 2, pageSize: 10 })
  assert.equal(paged.total, 12)
  assert.equal(paged.pageCount, 2)
  assert.deepEqual(paged.items.map(item => item.id), ['m10', 'm11'])
})
