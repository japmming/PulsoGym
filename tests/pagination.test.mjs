import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTableResult, normalizeTableQuery, sliceTable } from '../lib/pagination.ts'

test('page is clamped to the last existing page and returns that page items', () => {
  const items = Array.from({ length: 25 }, (_, index) => index + 1)
  const query = normalizeTableQuery({ page: 99, pageSize: 10, sort: 'createdAt' }, ['createdAt'])
  const result = sliceTable(items, query)
  assert.equal(result.page, 3)
  assert.equal(result.pageCount, 3)
  assert.deepEqual(result.items, [21, 22, 23, 24, 25])
  assert.equal(buildTableResult([], 0, query).page, 1)
})

test('table query normalizes untrusted values before querying', () => {
  const query = normalizeTableQuery({ page: -4, pageSize: 999, sort: 'DROP TABLE', direction: 'desc', search: '  hola  ' }, ['createdAt', 'name'])
  assert.equal(query.page, 1)
  assert.equal(query.pageSize, 20)
  assert.equal(query.sort, 'createdAt')
  assert.equal(query.direction, 'desc')
  assert.equal(query.search, 'hola')
})
