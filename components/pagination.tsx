"use client"

import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { PAGE_SIZE_OPTIONS } from "@/lib/pagination"

export { PAGE_SIZE_OPTIONS }

export type SortOption = { value: string; label: string }
export type SortState = { value: string; direction: "asc" | "desc" }

type PageData<T> = {
  page: number
  pageCount: number
  total: number
  items: T[]
  from: number
  to: number
}

/** Fallback local para listas pequeñas que no necesitan consultar la base de datos. */
export function paginate<T>(items: T[], page: number, pageSize: number): PageData<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize))
  const safePage = Math.min(Math.max(1, page), pageCount)
  const start = (safePage - 1) * pageSize
  return {
    page: safePage,
    pageCount,
    total: items.length,
    items: items.slice(start, start + pageSize),
    from: items.length === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, items.length),
  }
}

export function PageSizeSelect({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <label className="pagination-size">
      <span className="sr-only">Filas por página</span>
      <select
        aria-label="Filas por página"
        value={value}
        onChange={event => onChange(Number(event.target.value))}
      >
        {PAGE_SIZE_OPTIONS.map(size => <option key={size} value={size}>{size} filas</option>)}
      </select>
      <ChevronDown size={13} />
    </label>
  )
}

export function TableSort({
  value,
  direction,
  options,
  onChange,
}: {
  value: string
  direction: "asc" | "desc"
  options: readonly SortOption[]
  onChange: (sort: SortState) => void
}) {
  return (
    <div className="table-sort-controls">
      <label className="table-sort">
        <span className="sr-only">Criterio de ordenamiento</span>
        <select
          aria-label="Criterio de ordenamiento"
          value={value}
          onChange={event => onChange({ value: event.target.value, direction })}
        >
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <ChevronDown size={13} />
      </label>
      <button
        type="button"
        className="table-sort-direction"
        aria-label={direction === "asc" ? "Orden ascendente, cambiar a descendente" : "Orden descendente, cambiar a ascendente"}
        title={direction === "asc" ? "Ascendente" : "Descendente"}
        onClick={() => onChange({ value, direction: direction === "asc" ? "desc" : "asc" })}
      >
        {direction === "asc" ? "↑" : "↓"}
      </button>
    </div>
  )
}

type Props = {
  page: number
  pageCount: number
  total: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  noun?: string
}

export default function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
  noun = "registros",
}: Props) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)
  return (
    <div className="pagination-bar" aria-label="Paginación">
      <span className="pagination-info">
        {total === 0 ? `Sin ${noun}` : `Mostrando ${from}–${to} de ${total} ${noun}`}
      </span>
      <div className="pagination-actions">
        {onPageSizeChange && <PageSizeSelect value={pageSize} onChange={onPageSizeChange} />}
        <button
          type="button"
          className="pagination-button"
          aria-label="Página anterior"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={15} />
        </button>
        <span className="pagination-page">Página {page} de {pageCount}</span>
        <button
          type="button"
          className="pagination-button"
          aria-label="Página siguiente"
          disabled={page >= pageCount}
          onClick={() => onPageChange(page + 1)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  )
}
