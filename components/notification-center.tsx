"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Activity, Bell, CalendarDays, Check, Clock3, UserRoundX, X } from "lucide-react"
import { buildNotifications, countByCategory, type CommunicationData, type CommunicationSegment, type NotificationCategory } from "@/lib/notifications"

const STORAGE_KEY = "pulso:notificaciones-leidas"
const categories: NotificationCategory[] = ["sin-membresia", "sin-accesos", "por-vencer", "cumpleanos"]
const categoryLabels: Record<NotificationCategory, string> = {
  "sin-membresia": "Sin membresía",
  "sin-accesos": "Sin accesos",
  "por-vencer": "Por vencer",
  cumpleanos: "Cumpleaños",
}
const categoryIcons = { "sin-membresia": UserRoundX, "sin-accesos": Activity, "por-vencer": Clock3, cumpleanos: CalendarDays }

type Filter = NotificationCategory | "todas"

export default function NotificationCenter({ data, onOpenSegment }: { data: CommunicationData; onOpenSegment: (segment: CommunicationSegment) => void }) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState<string[]>([])
  const [filter, setFilter] = useState<Filter>("todas")
  const containerRef = useRef<HTMLDivElement>(null)

  const notifications = useMemo(() => buildNotifications(data), [data])
  const counts = useMemo(() => countByCategory(notifications), [notifications])
  const unseen = notifications.filter(item => !seen.includes(item.id))
  const visible = filter === "todas" ? notifications : notifications.filter(item => item.category === filter)

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")
      if (Array.isArray(stored)) setSeen(stored.filter((id): id is string => typeof id === "string"))
    } catch {
      localStorage.removeItem(STORAGE_KEY)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  function markRead(ids: string[]) {
    const next = [...new Set([...seen, ...ids])]
    setSeen(next)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }

  function openItem(segment: CommunicationSegment, id: string) {
    markRead([id])
    setOpen(false)
    onOpenSegment(segment)
  }

  return <div className="notification-wrap" ref={containerRef}>
    <button
      className="icon-button notification-button"
      aria-label={unseen.length ? `${unseen.length} notificaciones nuevas` : "Notificaciones"}
      aria-expanded={open}
      aria-controls="notification-panel"
      title="Notificaciones"
      onClick={() => setOpen(value => !value)}
    >
      {unseen.length > 0 && <i />}
      <Bell size={18} />
    </button>

    {open && <section className="notification-popover" id="notification-panel" role="dialog" aria-label="Notificaciones">
      <div className="notification-head">
        <div><div className="eyebrow">CERCANÍA CON TUS SOCIOS</div><h2>Notificaciones</h2></div>
        <button className="icon-button notification-close" aria-label="Cerrar notificaciones" onClick={() => setOpen(false)}><X size={15} /></button>
      </div>
      <p className="notification-subtitle">{unseen.length > 0 ? `${unseen.length} alertas nuevas · ${notifications.length} en total` : "Estás al día con tus socios"}</p>

      <div className="notification-tabs" role="tablist" aria-label="Filtrar notificaciones">
        <button role="tab" aria-selected={filter === "todas"} className={filter === "todas" ? "notification-tab notification-tab-active" : "notification-tab"} onClick={() => setFilter("todas")}>Todas<span>{notifications.length}</span></button>
        {categories.map(category => <button key={category} role="tab" aria-selected={filter === category} className={filter === category ? "notification-tab notification-tab-active" : "notification-tab"} onClick={() => setFilter(category)}>{categoryLabels[category]}<span>{counts[category]}</span></button>)}
      </div>

      <div className="notification-list">
        {visible.map(item => {
          const Icon = categoryIcons[item.category]
          return <button key={item.id} className={`notification-item ${seen.includes(item.id) ? "notification-read" : ""}`} onClick={() => openItem(item.segment, item.id)}>
            <span className={`notification-item-icon notif-${item.category}`}><Icon size={15} /></span>
            <span className="notification-item-copy"><strong>{item.memberName}</strong><small>{item.detail}</small><em>{categoryLabels[item.category]}</em></span>
            {!seen.includes(item.id) && <span className={`notification-dot severity-${item.severity}`} aria-label="Sin leer" />}
          </button>
        })}
        {visible.length === 0 && <div className="notification-empty"><Check size={18} /><strong>Sin alertas en este grupo</strong><small>Las alertas se actualizan con membresías, accesos y cumpleaños.</small></div>}
      </div>

      <div className="notification-footer">
        <button onClick={() => { if (unseen.length) markRead(unseen.map(item => item.id)) }} disabled={unseen.length === 0}><Check size={14} /> Marcar todo como leído</button>
        <button className="notification-all" onClick={() => { setOpen(false); onOpenSegment(notifications[0]?.segment ?? "Vencimientos") }}>Ver en Comunicaciones</button>
      </div>
    </section>}
  </div>
}
