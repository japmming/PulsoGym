'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, MessageCircle, Plus, Search, Users, X } from 'lucide-react'
import { createClassSession, listClassSessions, markClassAttendance, promoteClassWaitlist, reserveClass } from '@/app/actions/classes'
import type { ClassTableQuery, getClassSchedule } from '@/app/actions/classes'
import Pagination, { TableSort, type SortOption } from '@/components/pagination'
import { usePagedTable } from '@/components/use-paged-table'
import type { TableResult } from '@/lib/pagination'

type Schedule = Awaited<ReturnType<typeof getClassSchedule>>
type ScheduleSession = Schedule[number]

const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'startsAt', label: 'Horario' },
  { value: 'name', label: 'Clase' },
  { value: 'coach', label: 'Instructor' },
]

const categoryColors: Record<string, string> = { FUERZA: 'lime', PILATES: 'lilac', CARDIO: 'blue', BIENESTAR: 'peach' }
const weekdayFormatter = new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'America/Lima' })
const dateFormatter = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', timeZone: 'America/Lima' })
const timeFormatter = new Intl.DateTimeFormat('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Lima' })

function localDateString(date: Date) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Lima' }).format(date)
}
function moveDate(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}
function mondayOf(date: Date) {
  const day = (date.getDay() + 6) % 7
  return moveDate(date, -day)
}
function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
}

export default function ClassSchedule({ initialSessions, initialTable, canManage = true }: { initialSessions: Schedule; initialTable: TableResult<ScheduleSession>; canManage?: boolean }) {
  const router = useRouter()
  const [selectedDay, setSelectedDay] = useState(localDateString(new Date()))
  const [weekOffset, setWeekOffset] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [whatsappNotice, setWhatsappNotice] = useState<{ name: string; message: string; href: string } | null>(null)
  const [pending, startTransition] = useTransition()
  const {
    result: schedulePageData,
    query,
    pending: tablePending,
    patch,
    setPage: setSchedulePage,
    setSort,
    reload: reloadSchedule,
  } = usePagedTable<ScheduleSession, ClassTableQuery>(initialTable, listClassSessions, { page: 1, pageSize: initialTable.pageSize, sort: 'startsAt', direction: 'asc', search: '', date: '' })
  const weekStart = mondayOf(moveDate(new Date(), weekOffset * 7))
  const weekDates = Array.from({ length: 7 }, (_, index) => moveDate(weekStart, index))
  useEffect(() => { patch({ date: selectedDay, page: 1 }); setSelectedId(null) }, [selectedDay, patch])

  const allDaySessions = initialSessions.filter((session) => localDateString(session.startsAt) === selectedDay)
  const selected = initialSessions.find((session) => session.id === selectedId)
  const bookedTotal = allDaySessions.reduce((total, session) => total + session.attendees.length, 0)
  const waitingTotal = allDaySessions.reduce((total, session) => total + session.waitlist.length, 0)
  const dateLabel = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Lima' }).format(new Date(`${selectedDay}T12:00:00-05:00`))
  const weekLabel = `${dateFormatter.format(weekStart)} – ${dateFormatter.format(moveDate(weekStart, 6))}`

  function runAction(action: () => Promise<unknown>, successMessage: string) {
    setError('')
    setNotice('')
    startTransition(async () => {
      try {
        await action()
        setNotice(successMessage)
        reloadSchedule()
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo completar la acción')
      }
    })
  }

  function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    runAction(() => createClassSession({
      name: String(data.get('name') ?? ''), coach: String(data.get('coach') ?? ''), date: selectedDay,
      time: String(data.get('time') ?? ''), durationMinutes: Number(data.get('duration') ?? 50),
      capacity: Number(data.get('capacity') ?? 12), category: String(data.get('category') ?? 'FUERZA'),
    }), 'Clase agregada al horario')
    setShowForm(false)
  }

  function handlePromote(reservationId: string, memberName: string) {
    setError('')
    setNotice('')
    setWhatsappNotice(null)
    startTransition(async () => {
      try {
        const result = await promoteClassWaitlist(reservationId)
        if (result.status === 'no-credits') {
          setError(`${result.memberName} no tiene créditos para confirmar el lugar.`)
          setWhatsappNotice({ name: result.memberName, message: result.message, href: result.href })
          return
        }
        const creditLabel = result.creditsRemaining === null ? '' : ` · ${result.creditsRemaining} créditos restantes`
        setNotice(`${result.memberName} pasó a la clase${creditLabel}`)
        reloadSchedule()
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo promover al socio')
      }
    })
  }

  function handleReserve(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const data = new FormData(event.currentTarget)
    const name = String(data.get('memberName') ?? '')
    const form = event.currentTarget
    runAction(async () => {
      await reserveClass(selected.id, name)
      form.reset()
    }, 'Reserva registrada')
  }

  return <div className="class-schedule">
    <div className="member-page-heading"><div><div className="eyebrow">PLANIFICACIÓN DEL ESTUDIO</div><h1>Clases y horarios</h1><p>{canManage ? 'Organiza tus sesiones, reservas y asistencia desde un solo lugar.' : 'Consulta el calendario y las reservas del estudio.'}</p></div>{canManage && <button type="button" className="add-member-button" onClick={() => setShowForm((value) => !value)}>{showForm ? <X size={16} /> : <Plus size={16} />}{showForm ? 'Cancelar' : 'Crear clase'}</button>}</div>
    {(notice || error) && <div className={`class-notice ${error ? 'class-notice-error' : ''}`} role={error ? 'alert' : 'status'}><Check size={15} />{error || notice}<button type="button" aria-label="Cerrar aviso" onClick={() => { setNotice(''); setError(''); setWhatsappNotice(null) }}><X size={14} /></button></div>}
    {whatsappNotice && <div className="class-notice class-notice-whatsapp" role="status"><MessageCircle size={15} /><span>Mensaje listo para {whatsappNotice.name}. Revisa el texto antes de enviarlo.</span><a href={whatsappNotice.href} target="_blank" rel="noreferrer">Preparar WhatsApp</a></div>}
    {canManage && showForm && <form className="member-form surface" onSubmit={handleCreate}><div className="member-form-heading"><div><strong>Nueva clase</strong><small>Se programará para {dateLabel}.</small></div></div><label>Nombre de la clase<input name="name" required maxLength={100} placeholder="Ej. Yoga flow" /></label><label>Instructor/a<input name="coach" required maxLength={100} placeholder="Nombre del instructor" /></label><label>Hora de inicio<input name="time" required type="time" defaultValue="12:30" /></label><label>Duración (minutos)<input name="duration" required type="number" min="10" max="240" defaultValue="50" /></label><label>Aforo máximo<input name="capacity" required type="number" min="1" max="100" defaultValue="12" /></label><label>Disciplina<select name="category" defaultValue="FUERZA"><option>FUERZA</option><option>PILATES</option><option>CARDIO</option><option>BIENESTAR</option></select></label><button className="class-create-submit" type="submit" disabled={pending}><Plus size={15} />{pending ? 'Guardando…' : 'Agregar al horario'}</button></form>}
    <div className="class-schedule-stats"><article className="surface member-stat"><span>Clases del día</span><strong>{allDaySessions.length}</strong><small>Sesiones programadas</small></article><article className="surface member-stat"><span>Reservas confirmadas</span><strong>{bookedTotal}</strong><small>En todas las sesiones</small></article><article className="surface member-stat"><span>En lista de espera</span><strong>{waitingTotal}</strong><small>Socios esperando lugar</small></article></div>
    <section className="surface class-calendar"><div className="class-calendar-top"><div><div className="eyebrow">AGENDA SEMANAL</div><h2><CalendarDays size={17} />{weekLabel}</h2></div><div className="class-week-controls"><button type="button" aria-label="Semana anterior" onClick={() => { setWeekOffset((value) => Math.max(-1, value - 1)); setSelectedDay(localDateString(moveDate(new Date(`${selectedDay}T12:00:00-05:00`), -7))) }}><ArrowLeft size={16} /></button><button type="button" onClick={() => { setWeekOffset(0); setSelectedDay(localDateString(new Date())) }}>Hoy</button><button type="button" aria-label="Semana siguiente" onClick={() => { setWeekOffset((value) => Math.min(1, value + 1)); setSelectedDay(localDateString(moveDate(new Date(`${selectedDay}T12:00:00-05:00`), 7))) }}><ArrowRight size={16} /></button></div></div>
      <div className="class-week-strip">{weekDates.map((date) => { const key = localDateString(date); return <button key={key} className={`class-week-day ${selectedDay === key ? 'class-week-active' : ''}`} aria-pressed={selectedDay === key} onClick={() => setSelectedDay(key)}><span>{weekdayFormatter.format(date).replace('.', '')}</span><strong>{dateFormatter.format(date).split(' ')[0]}</strong><i /></button> })}</div>
      <div className="class-list-toolbar"><div><h3>{dateLabel}</h3><span>{schedulePageData.total} clases · {allDaySessions.filter((session) => session.attendees.length >= session.capacity).length} completas</span></div><label className="class-search"><Search size={15} /><input aria-label="Buscar clase o instructor" placeholder="Buscar clase o instructor" value={query.search ?? ''} onChange={(event) => patch({ search: event.target.value })} /></label><TableSort value={query.sort ?? 'startsAt'} direction={query.direction === 'desc' ? 'desc' : 'asc'} options={SORT_OPTIONS} onChange={({ value, direction }) => setSort(value, direction)} /></div>
      <div className="schedule-list" aria-busy={tablePending}>{schedulePageData.items.length ? schedulePageData.items.map((session) => { const color = categoryColors[session.category] ?? 'lime'; const start = new Date(session.startsAt); return <article className={`schedule-session ${selectedId === session.id ? 'schedule-session-selected' : ''}`} key={session.id}><div className="schedule-time"><strong>{timeFormatter.format(start)}</strong><span>{session.durationMinutes} min</span></div><span className={`schedule-class-icon ${color}`}>{session.category.slice(0, 2)}</span><div className="schedule-session-info"><strong>{session.name}</strong><span>{session.coach} · Sala principal</span><em className={`schedule-tag schedule-${color}`}>{session.category}</em></div><div className="schedule-capacity"><div><Users size={14} /><strong>{session.attendees.length}</strong><span>/{session.capacity}</span></div><div className="schedule-progress"><i style={{ width: `${Math.min(100, session.attendees.length / session.capacity * 100)}%` }} /></div>{session.waitlist.length > 0 && <small>{session.waitlist.length} en espera</small>}</div><button type="button" className="schedule-manage" onClick={() => setSelectedId(selectedId === session.id ? null : session.id)}>{selectedId === session.id ? 'Cerrar' : canManage ? 'Gestionar' : 'Ver'}<ArrowRight size={14} /></button></article> }) : <div className="directory-empty">No hay clases programadas para este día.</div>}</div>
      <Pagination page={schedulePageData.page} pageCount={schedulePageData.pageCount} total={schedulePageData.total} pageSize={schedulePageData.pageSize} onPageChange={setSchedulePage} onPageSizeChange={pageSize => patch({ pageSize })} noun="clases" />
      <div className="schedule-footer"><span><Clock3 size={14} /> Horario local · Lima, Perú</span><span>Reservas y asistencia guardadas en la nube</span></div>
    </section>
    {selected && <section className="surface class-roster"><div className="section-head"><div><div className="eyebrow">GESTIÓN DE ASISTENCIA</div><h2>{selected.name}</h2><p>{timeFormatter.format(new Date(selected.startsAt))} · {selected.coach} · {selected.attendees.length} de {selected.capacity} lugares</p></div><button type="button" className="icon-button" aria-label="Cerrar detalle" onClick={() => setSelectedId(null)}><X size={17} /></button></div>{canManage && <form className="class-reserve-form" onSubmit={handleReserve}><label htmlFor="class-member-name">Agregar socio a la clase</label><div><input id="class-member-name" name="memberName" required maxLength={120} placeholder="Nombre del socio" /><button className="class-create-submit" type="submit" disabled={pending}><Plus size={15} />Reservar lugar</button></div></form>}<div className="roster-columns"><div><div className="roster-heading">RESERVAS <span>{selected.attendees.length}</span></div>{selected.attendees.map((person) => <div className="roster-person" key={person.id}><span className="roster-avatar">{initials(person.name)}</span><strong>{person.name}</strong>{canManage ? <button type="button" className={`attendance-button ${person.attended ? 'attendance-confirmed' : ''}`} disabled={person.attended || pending} aria-pressed={person.attended} onClick={() => runAction(() => markClassAttendance(person.id), 'Asistencia registrada')}>{person.attended ? <><Check size={14} />Asistió</> : <><Check size={14} />Marcar asistencia</>}</button> : <span className="attendance-readonly">{person.attended ? 'Asistió' : 'Pendiente'}</span>}</div>)}</div><div><div className="roster-heading">LISTA DE ESPERA <span>{selected.waitlist.length}</span></div>{selected.waitlist.length ? selected.waitlist.map((person) => <div className="roster-person" key={person.id}><span className="roster-avatar">{initials(person.name)}</span><strong>{person.name}</strong>{canManage && <button type="button" className="waitlist-promote" disabled={pending || selected.attendees.length >= selected.capacity} onClick={() => handlePromote(person.id, person.name)}>Asignar lugar</button>}</div>) : <p className="roster-empty">No hay socios en espera.</p>}</div></div></section>}
  </div>
}
