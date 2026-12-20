"use client"

import { useCallback, useEffect, useRef, useState, useTransition } from "react"
import type { SortDirection, TableQuery, TableResult } from "@/lib/pagination"

/**
 * Estado compartido por las tablas paginadas en servidor.
 * Cualquier cambio de filtros, búsqueda, orden o tamaño reinicia la página
 * y vuelve a consultar la base de datos; la búsqueda tiene un pequeño debounce.
 */
export function usePagedTable<T, Q extends TableQuery>(
  initial: TableResult<T>,
  load: (query: Q) => Promise<TableResult<T>>,
  initialQuery: Q,
) {
  const [result, setResult] = useState(initial)
  const [query, setQuery] = useState<Q>(initialQuery)
  const [pending, startTransition] = useTransition()
  const mounted = useRef(false)
  const latest = useRef(query)
  latest.current = query

  const run = useCallback((next: Q) => {
    startTransition(async () => {
      try {
        setResult(await load(next))
      } catch {
        // La acción ya muestra su error en la mutación; aquí conservamos la última tabla válida.
      }
    })
  }, [load])

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    const timer = setTimeout(() => run(query), 220)
    return () => clearTimeout(timer)
  }, [query, run])

  const patch = useCallback((partial: Partial<Q>) => {
    setQuery(current => ({
      ...current,
      ...partial,
      page: partial.page ?? 1,
    }))
  }, [])

  const setPage = useCallback((page: number) => {
    setQuery(current => ({ ...current, page }))
  }, [])

  const setSort = useCallback((sort: string, direction: SortDirection) => {
    setQuery(current => ({ ...current, sort, direction, page: 1 }))
  }, [])

  const reload = useCallback(() => run(latest.current), [run])

  return { result, query, pending, patch, setPage, setSort, reload }
}
