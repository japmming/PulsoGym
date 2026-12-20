"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { CornerDownLeft, Search, type LucideIcon } from "lucide-react"

export type PaletteItem = {
  id: string
  label: string
  hint?: string
  icon: LucideIcon
  run: () => void
}

export default function CommandPalette({
  open,
  items,
  onClose,
}: {
  open: boolean
  items: PaletteItem[]
  onClose: () => void
}) {
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("es")
    if (!normalized) return items
    return items.filter(item => `${item.label} ${item.hint ?? ""}`.toLocaleLowerCase("es").includes(normalized))
  }, [items, query])

  useEffect(() => {
    if (!open) return
    setQuery("")
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    setActiveIndex(index => Math.min(index, Math.max(filtered.length - 1, 0)))
  }, [filtered.length])

  if (!open) return null

  function run(item: PaletteItem) {
    onClose()
    item.run()
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActiveIndex(index => (index + 1) % Math.max(filtered.length, 1))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex(index => (index - 1 + Math.max(filtered.length, 1)) % Math.max(filtered.length, 1))
    } else if (event.key === "Enter" && filtered[activeIndex]) {
      event.preventDefault()
      run(filtered[activeIndex])
    }
  }

  return <div className="command-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="command-dialog" role="dialog" aria-modal="true" aria-labelledby="command-title">
      <h2 id="command-title" className="sr-only">Buscar y navegar</h2>
      <label className="command-search">
        <Search size={18} />
        <input
          ref={inputRef}
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Buscar una sección o acción…"
          aria-label="Buscar una sección o acción"
          autoComplete="off"
        />
        <kbd>ESC</kbd>
      </label>
      <div className="command-results" role="listbox" aria-label="Resultados">
        {filtered.map((item, index) => {
          const Icon = item.icon
          return <button
            type="button"
            key={item.id}
            role="option"
            aria-selected={index === activeIndex}
            className={`command-item ${index === activeIndex ? "command-item-active" : ""}`}
            onMouseEnter={() => setActiveIndex(index)}
            onClick={() => run(item)}
          >
            <span className="command-item-icon"><Icon size={16} /></span>
            <span className="command-item-copy"><strong>{item.label}</strong>{item.hint && <small>{item.hint}</small>}</span>
            <CornerDownLeft size={14} />
          </button>
        })}
        {filtered.length === 0 && <p className="command-empty">No encontramos una sección con ese nombre.</p>}
      </div>
      <footer className="command-footer">
        <span><kbd>↑</kbd><kbd>↓</kbd> moverse</span>
        <span><kbd>↵</kbd> abrir</span>
        <span className="command-brand">pulso<span>.</span></span>
      </footer>
    </section>
  </div>
}
