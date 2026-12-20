"use client"

import { useEffect, useState } from "react"
import { ArrowUpRight, CalendarClock, Clock3, MessageCircle, Search, Send, UsersRound } from "lucide-react"
import type { CommunicationSegment } from "@/lib/notifications"
import { whatsappHref } from "@/lib/whatsapp"
import Pagination, { TableSort, type SortOption } from "@/components/pagination"
import { usePagedTable } from "@/components/use-paged-table"
import type { TableResult } from "@/lib/pagination"
import { listCommunicationRecipients, type CommunicationData } from "@/app/actions/communications"

type Contact = { id: string; memberName: string; phone: string | null }
type Expiring = Contact & { planName: string; endsOn: string; daysLeft: number }
type ClassReminder = Contact & { className: string; coach: string; startsAt: string; category: string }
type Inactive = Contact & { lastVisit: string | null }
type FormerMember = Contact & { planName: string; endsOn: string; daysSinceEnd: number }
type Birthday = Contact & { birthdayOn: string; daysUntil: number }
type Props = { data: CommunicationData; initialTable: TableResult<Item>; onAddContact: () => void; initialSegment?: CommunicationSegment }
type Segment = CommunicationSegment
type Item = Expiring | Inactive | FormerMember | ClassReminder | Birthday

const SORT_OPTIONS: readonly SortOption[] = [
  { value: "urgency", label: "Urgencia" },
  { value: "name", label: "Nombre" },
]

const segmentDetails: Record<Segment, { title: string; description: string; hint: string }> = {
  Vencimientos: {
    title: "Por vencer esta semana",
    description: "Personas a las que les quedan 7 días o menos para renovar.",
    hint: "Sugerencia: escribe 3 días antes del vencimiento. Un recordatorio a tiempo evita que se enfríe la renovación.",
  },
  "Sin acceso": {
    title: "Sin registrar acceso",
    description: "Socios con membresía vigente que no registran entrada hace 30 días o más.",
    hint: "Sugerencia: un mensaje cercano funciona mejor que uno de venta. Pregunta cómo van y ofrece ayuda para retomar.",
  },
  "Sin membresía": {
    title: "Sin membresía hace tiempo",
    description: "Personas cuya última membresía terminó hace más de un mes y no tienen una activa.",
    hint: "Sugerencia: hazlo personal y sin presión. Un simple \"te extrañamos\" abre más puertas que una promoción.",
  },
  Clases: {
    title: "Reservas para mañana",
    description: "Socios con clase reservada mañana. Un recordatorio reduce ausencias.",
    hint: "Sugerencia: envíalo la tarde anterior. Un mensaje corto con la hora basta para que confirmen o avisen.",
  },
  Cumpleaños: {
    title: "Cumpleaños de la semana",
    description: "Socios que cumplen años en los próximos 7 días. Un saludo cercano fortalece la relación.",
    hint: "Sugerencia: mantenlo breve y genuino. Un saludo de cumpleaños se recuerda más que cualquier promoción.",
  },
}

function dueLabel(daysLeft: number) {
  if (daysLeft === 0) return "vence hoy"
  if (daysLeft === 1) return "vence mañana"
  return `vence en ${daysLeft} días`
}

function endedLabel(daysSinceEnd: number) {
  if (daysSinceEnd > 60) return "más de 2 meses sin membresía"
  return "más de 1 mes sin membresía"
}

function birthdayLabel(daysUntil: number) {
  if (daysUntil === 0) return "cumple años hoy"
  if (daysUntil === 1) return "cumple años mañana"
  return `cumple años en ${daysUntil} días`
}

function longDate(value: string) {
  return new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "long", timeZone: "America/Lima" }).format(new Date(`${value}T12:00:00Z`))
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Lima" }).format(new Date(value))
}

export default function CommunicationsCenter({ data, initialTable, onAddContact, initialSegment = "Vencimientos" }: Props) {
  const [segment, setSegment] = useState<Segment>(initialSegment)
  const [template, setTemplate] = useState<string | null>(null)
  const {
    result: pageData,
    query,
    patch,
    setPage,
    setSort,
  } = usePagedTable<Item, { page: number; pageSize: number; sort: string; direction: "asc" | "desc"; search: string; segment: string }>(
    initialTable,
    async next => {
      const result = await listCommunicationRecipients(next)
      return { items: result.items as Item[], total: result.total, page: result.page, pageCount: result.pageCount, pageSize: result.pageSize }
    },
    { page: 1, pageSize: initialTable.pageSize, sort: "urgency", direction: "asc", search: "", segment: initialSegment },
  )

  useEffect(() => { patch({ segment, page: 1 }) }, [segment, patch])

  function messageFor(item: Item) {
    if ("daysSinceEnd" in item) {
      return currentTemplate
        .replaceAll("{nombre}", item.memberName.split(/\s+/)[0] ?? item.memberName)
        .replaceAll("{gimnasio}", data.gymName)
        .replaceAll("{plan}", item.planName)
        .replaceAll("{dias}", endedLabel(item.daysSinceEnd))
    }
    if ("startsAt" in item) {
      return currentTemplate
        .replaceAll("{nombre}", item.memberName.split(/\s+/)[0] ?? item.memberName)
        .replaceAll("{clase}", item.className)
        .replaceAll("{coach}", item.coach)
        .replaceAll("{fecha}", dateLabel(item.startsAt))
    }
    if ("birthdayOn" in item) {
      return currentTemplate
        .replaceAll("{nombre}", item.memberName.split(/\s+/)[0] ?? item.memberName)
        .replaceAll("{gimnasio}", data.gymName)
    }
    const firstName = item.memberName.split(/\s+/)[0] ?? item.memberName
    const planName = "planName" in item ? item.planName : "tu plan"
    const endsOn = "endsOn" in item ? longDate(item.endsOn) : ""
    return currentTemplate
      .replaceAll("{nombre}", firstName)
      .replaceAll("{gimnasio}", data.gymName)
      .replaceAll("{plan}", planName)
      .replaceAll("{fecha}", endsOn)
  }

  const counts: Record<Segment, number> = {
    Vencimientos: data.endingSoon.length,
    "Sin acceso": data.inactive.length,
    "Sin membresía": data.withoutMembership.length,
    Clases: data.classReminders.length,
    Cumpleaños: data.birthdays.length,
  }
  const items = pageData.items
  const defaultTemplate = segment === "Vencimientos"
    ? "Hola {nombre}, te escribimos de {gimnasio}. Tu plan {plan} vence el {fecha}. Si quieres, puedo ayudarte a renovarlo."
    : segment === "Sin acceso"
      ? "Hola {nombre}, te escribimos de {gimnasio}. Hace unos días no te vemos por aquí. Si necesitas ayuda para retomar, con gusto te apoyamos."
      : segment === "Sin membresía"
        ? "Hola {nombre}, te escribimos de {gimnasio}. Hace {dias} que terminó tu plan {plan} y nos encantaría volver a verte. Si quieres, te cuento las opciones disponibles."
        : segment === "Clases"
          ? "Hola {nombre}, te recordamos tu clase de {clase} mañana, {fecha}, con {coach}. Si no podrás asistir, avísanos para liberar tu lugar."
          : "Hola {nombre}, de parte de todo el equipo de {gimnasio} te deseamos un feliz cumpleaños. ¡Esperamos verte pronto!"
  const currentTemplate = template ?? defaultTemplate
  const cards = [
    { label: "Vencen esta semana", value: counts.Vencimientos, tone: "lavender", Icon: CalendarClock },
    { label: "Sin acceso reciente", value: counts["Sin acceso"], tone: "mint", Icon: UsersRound },
    { label: "Sin membresía", value: counts["Sin membresía"], tone: "sand", Icon: Clock3 },
  ] as const

  return <section className="communications">
    <div className="communications-heading">
      <div>
        <div className="eyebrow">MENSAJES PERSONALIZADOS</div>
        <h1>Comunicaciones</h1>
        <p>Encuentra a quién escribir y prepara un mensaje claro desde un solo lugar.</p>
      </div>
      <div className="communications-note"><MessageCircle size={16} /><span>Sin envíos masivos: cada mensaje se abre en WhatsApp</span></div>
    </div>
    <div className="comm-cards">
      {cards.map(card => <article className={`comm-card ${card.tone}`} key={card.label}><span className="comm-card-icon"><card.Icon size={18} /></span><div><div className="comm-card-label">{card.label}</div><div className="comm-card-value">{card.value}</div></div></article>)}
    </div>
    <div className="communications-layout">
      <div className="surface audience-panel">
        <div className="audience-head">
          <div><div className="eyebrow">A QUIÉN ESCRIBIR</div><h2>Elige un grupo</h2></div>
          <div className="member-search-field audience-search">
            <Search size={16} />
            <input aria-label="Buscar destinatario" placeholder="Buscar por nombre o teléfono" value={query.search ?? ""} onChange={event => patch({ search: event.target.value })} />
          </div>
        </div>
        <div className="audience-tabs" role="tablist" aria-label="Segmentos de comunicación">
          {(Object.keys(counts) as Segment[]).map(name => <button key={name} type="button" role="tab" aria-selected={segment === name} className={`audience-tab ${segment === name ? "active" : ""}`} onClick={() => { setSegment(name); setTemplate(null) }}>{name}<span>{counts[name]}</span></button>)}
        </div>
        <div className="communication-list-head">
          <div><strong>{segmentDetails[segment].title}</strong><p>{segmentDetails[segment].description}</p></div>
          <div className="communication-list-tools">
            <TableSort value={query.sort ?? "urgency"} direction={query.direction === "desc" ? "desc" : "asc"} options={SORT_OPTIONS} onChange={({ value, direction }) => setSort(value, direction)} />
            <span className="audience-count">{pageData.total} socios</span>
          </div>
        </div>
        <div className="communication-list">
          {items.map(item => {
            const detail = "daysSinceEnd" in item
              ? `${item.planName} · ${endedLabel(item.daysSinceEnd)}`
              : "daysLeft" in item
                ? `${item.planName} · ${dueLabel(item.daysLeft)}`
                : "startsAt" in item
                  ? `${item.className} · ${dateLabel(item.startsAt)}`
                  : "birthdayOn" in item
                    ? (item.daysUntil === 0 ? "Cumple años hoy" : `Cumple años en ${item.daysUntil} días`)
                    : "Membresía vigente · sin accesos en los últimos 30 días"
            const hasPhone = Boolean(item.phone && item.phone.replace(/\D/g, "").length >= 10)
            return <article className="communication-person" key={item.id}><span className="member-avatar tint-lime">{item.memberName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase()}</span><span className="communication-person-copy"><strong>{item.memberName}</strong><small>{detail}</small></span>{hasPhone ? <a className="whatsapp-send" href={whatsappHref(item.phone!, messageFor(item))} target="_blank" rel="noreferrer" aria-label={`Abrir WhatsApp para ${item.memberName}`}><MessageCircle size={14} /> Preparar mensaje <ArrowUpRight size={13} /></a> : <button type="button" className="contact-needed" onClick={onAddContact}>Agregar teléfono</button>}</article>
          })}
          {items.length === 0 && <div className="communication-empty"><span className="communication-empty-icon"><Send size={18} /></span><strong>Todo al día</strong><p>No hay socios en este segmento por ahora. La lista se actualiza con tus membresías, accesos y reservas.</p></div>}
          <Pagination page={pageData.page} pageCount={pageData.pageCount} total={pageData.total} pageSize={pageData.pageSize} onPageChange={setPage} onPageSizeChange={pageSize => patch({ pageSize })} noun="socios" />
        </div>
      </div>
      <aside className="surface message-editor"><div className="eyebrow">PLANTILLA DE {segment.toUpperCase()}</div><h2>Tu mensaje</h2><p>Personaliza el texto antes de abrir WhatsApp. Cada botón prepara un mensaje individual, sin enviarlo automáticamente.</p><label htmlFor="message-template">Mensaje para el socio</label><textarea id="message-template" value={currentTemplate} onChange={event => setTemplate(event.target.value)} rows={7} /><div className="message-variables"><span>Variables disponibles</span><small>{segment === "Vencimientos" ? "{nombre} · {gimnasio} · {plan} · {fecha}" : segment === "Sin acceso" ? "{nombre} · {gimnasio}" : segment === "Sin membresía" ? "{nombre} · {gimnasio} · {plan} · {dias}" : segment === "Clases" ? "{nombre} · {clase} · {coach} · {fecha}" : "{nombre} · {gimnasio}"}</small></div><button type="button" className="template-reset" onClick={() => setTemplate(null)}>Restaurar plantilla</button><div className="manual-note"><MessageCircle size={15} /><span>WhatsApp se abre con el texto listo. Tú revisas y pulsas enviar.</span></div></aside>
    </div>
  </section>
}
