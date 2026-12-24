/** Parámetros comunes de las consultas paginadas en servidor. */

export const DEFAULT_PAGE_SIZE = 10
export const PAGE_SIZE_OPTIONS = [10, 15, 20] as const

export type SortDirection = "asc" | "desc"

export type TableQuery = {
  page?: number | string | null
  pageSize?: number | string | null
  sort?: string | null
  direction?: SortDirection | string | null
  search?: string | null
}

export type NormalizedTableQuery = {
  page: number
  pageSize: number
  offset: number
  sort: string
  direction: SortDirection
  search: string
}

export type TableResult<T> = {
  items: T[]
  total: number
  page: number
  pageCount: number
  pageSize: number
}

function integer(value: unknown, fallback: number, min: number, max: number) {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

/** Normaliza entradas no confiables (searchParams, cliente) antes de tocar la base de datos. */
export function normalizeTableQuery(
  query: TableQuery = {},
  allowedSorts: readonly string[] = [],
): NormalizedTableQuery {
  const pageSize = integer(query.pageSize, DEFAULT_PAGE_SIZE, 10, 20)
  const page = integer(query.page, 1, 1, 100_000)
  const sort = typeof query.sort === "string" && allowedSorts.includes(query.sort)
    ? query.sort
    : allowedSorts[0] ?? ""
  const direction = query.direction === "desc" ? "desc" : "asc"
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 120) : ""
  return { page, pageSize, offset: (page - 1) * pageSize, sort, direction, search }
}

export function buildTableResult<T>(
  items: T[],
  total: number,
  query: NormalizedTableQuery,
): TableResult<T> {
  const pageCount = Math.max(1, Math.ceil(total / query.pageSize))
  const page = Math.min(Math.max(1, query.page), pageCount)
  return {
    items,
    total,
    page,
    pageSize: query.pageSize,
    pageCount,
  }
}

/**
 * Corta una lista ya filtrada y ordenada en el servidor.
 * Las acciones la usan para devolver sólo la página solicitada al cliente.
 */
export function sliceTable<T>(items: T[], query: NormalizedTableQuery): TableResult<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / query.pageSize))
  const page = Math.min(Math.max(1, query.page), pageCount)
  const offset = (page - 1) * query.pageSize
  return buildTableResult(items.slice(offset, offset + query.pageSize), items.length, { ...query, page })
}

/** Comparador genérico para ordenar en servidor sin duplicar lógica en cada acción. */
export function compareBy<T>(value: (item: T) => string | number | null, direction: "asc" | "desc") {
  return (a: T, b: T) => {
    const left = value(a)
    const right = value(b)
    if (left === right) return 0
    if (left === null) return direction === "asc" ? -1 : 1
    if (right === null) return direction === "asc" ? 1 : -1
    const result = typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left).localeCompare(String(right), "es", { numeric: true })
    return direction === "asc" ? result : -result
  }
}
