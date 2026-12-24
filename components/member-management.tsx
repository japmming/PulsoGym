"use client"

import { useState, useTransition, type FormEvent } from "react"
import { ArrowUpRight, Search, UserRoundPlus, UserRoundCheck, UserRoundX, X } from "lucide-react"
import { createGymMember, listGymMembers, toggleGymMember, updateGymMemberProfile, type GymMemberRecord, type MemberCounts, type MemberTableQuery } from "@/app/actions/gym-members"
import type { MembershipPlan } from "@/app/actions/memberships"
import MemberPortalAccess from "@/components/member-portal-access"
import Pagination, { TableSort, type SortOption } from "@/components/pagination"
import { usePagedTable } from "@/components/use-paged-table"
import type { TableResult } from "@/lib/pagination"

type Member = GymMemberRecord
type Props = { initialTable: TableResult<Member>; counts: MemberCounts; plans: MembershipPlan[]; canManage?: boolean }

const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'createdAt', label: 'Más recientes' },
  { value: 'name', label: 'Nombre' },
  { value: 'status', label: 'Estado' },
]

function statusTone(status: Member['status']) {
  if (status === 'Activo') return 'status-active'
  if (status === 'Congelado') return 'status-paused'
  return 'status-expired'
}

export default function MemberManagement({ initialTable, counts, plans, canManage = true }: Props) {
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const {
    result: pageData,
    query,
    pending,
    patch,
    setPage,
    setSort,
    reload,
  } = usePagedTable<Member, MemberTableQuery>(initialTable, listGymMembers, { page: 1, pageSize: initialTable.pageSize, sort: 'createdAt', direction: 'desc', search: '', status: '' })
  const filter = query.status || 'Todos'
  const [showForm, setShowForm] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [document, setDocument] = useState("")
  const [phone, setPhone] = useState("")
  const [birthDate, setBirthDate] = useState("")
  const [email, setEmail] = useState("")
  const [planId, setPlanId] = useState(plans.find(plan => plan.isActive)?.id ?? "")

  function submitMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    startTransition(async () => {
      try {
        await createGymMember({ name, documentNumber: document, phone, birthDate, email, planId })
        setName("")
        setDocument("")
        setPhone("")
        setBirthDate("")
        setEmail("")
        setShowForm(false)
        reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "No se pudo guardar el socio.")
      }
    })
  }

  function saveProfile(memberId: string) {
    setError(null)
    startTransition(async () => {
      try {
        await updateGymMemberProfile(memberId, { phone, birthDate, email })
        reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "No se pudieron guardar los datos del socio.")
      }
    })
  }

  function toggleMember(memberId: string) {
    setError(null)
    startTransition(async () => {
      try {
        await toggleGymMember(memberId)
        reload()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "No se pudo actualizar el socio.")
      }
    })
  }

  return <section className="member-management" aria-labelledby="members-title">
    <div className="member-page-heading"><div><div className="eyebrow">TU COMUNIDAD</div><h1 id="members-title">Gestión de miembros</h1><p>Perfiles, membresías y actividad de tu comunidad.</p></div>{canManage && <button type="button" className="add-member-button" aria-label="Nuevo miembro" onClick={() => { setError(null); setShowForm(value => !value) }}><UserRoundPlus size={16} />Nuevo miembro</button>}{error && !showForm && <p className="form-error" role="alert">{error}</p>}</div>
    <div className="member-stats"><article className="surface member-stat"><span>Miembros registrados</span><strong>{counts.total}</strong><small>En todos los planes</small></article><article className="surface member-stat"><span>Activos</span><strong>{counts.active}</strong><small>Con acceso vigente</small></article><article className="surface member-stat"><span>Membresías vencidas</span><strong>{counts.expired}</strong><small>Requieren seguimiento</small></article></div>
    {canManage && showForm && <form className="surface member-form" onSubmit={submitMember}><div className="member-form-heading"><div><strong>Registrar miembro</strong><small>Los campos marcados son obligatorios.</small></div><button type="button" className="icon-button" aria-label="Cerrar formulario" onClick={() => setShowForm(false)}><X size={16} /></button></div><label>Nombre completo<input required value={name} onChange={event => setName(event.target.value)} placeholder="Ej. Camila Ruiz" /></label><label>Documento (opcional)<input inputMode="numeric" minLength={6} maxLength={12} pattern="[0-9]{6,12}" value={document} onChange={event => setDocument(event.target.value)} placeholder="8 a 12 dígitos" /></label><label>WhatsApp (opcional)<input type="tel" value={phone} onChange={event => setPhone(event.target.value)} placeholder="+51 987 654 321" /></label><label>Fecha de nacimiento (opcional)<input type="date" max={new Date().toISOString().slice(0, 10)} value={birthDate} onChange={event => setBirthDate(event.target.value)} /></label><label>Correo electrónico (opcional)<input type="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="socio@correo.com" /></label><label>Plan<select required value={planId} onChange={event => setPlanId(event.target.value)} disabled={!plans.length || isPending}><option value="" disabled>Selecciona un plan</option>{plans.filter(item => item.isActive).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{!plans.some(item => item.isActive) && <p role="status">Crea primero un plan activo para asignarlo a este socio.</p>}{error && <p className="form-error" role="alert">{error}</p>}<button type="submit" className="add-member-button" disabled={isPending || !plans.some(item => item.isActive)}>{isPending ? "Guardando…" : "Guardar miembro"}</button></form>}
    <div className="surface member-directory"><div className="member-directory-tools"><label className="directory-search"><Search size={16} /><input aria-label="Buscar miembros" placeholder="Buscar por nombre, documento o plan" value={query.search ?? ''} onChange={event => patch({ search: event.target.value })} /></label><div className="member-filters" aria-label="Filtrar por estado">{["Todos", "Activo", "Congelado", "Vencido", "Inactivo"].map(status => <button key={status} type="button" className={filter === status ? "member-filter-active" : ""} onClick={() => patch({ status: status === 'Todos' ? '' : status })}>{status}</button>)}</div><TableSort value={query.sort ?? 'createdAt'} direction={query.direction === 'desc' ? 'desc' : 'asc'} options={SORT_OPTIONS} onChange={({ value, direction }) => setSort(value, direction)} /></div>
      <div className="directory-table" aria-busy={pending}><div className="directory-head"><span>MIEMBRO</span><span>PLAN ACTUAL</span><span>ESTADO</span><span>ÚLTIMA VISITA</span><span>ACCIÓN</span></div>{pageData.items.map(member => <div className="directory-row" key={member.id}><button type="button" className="directory-member" data-label="Miembro" onClick={() => { setSelected(selected === member.id ? null : member.id); setPhone(member.phone ?? ""); setBirthDate(member.birthDate ?? ""); setEmail(member.email ?? "") }}><span className={`member-avatar ${member.color}`}>{member.initials}</span><span><strong>{member.name}</strong><small>{member.documentNumber ? `Documento ${member.documentNumber}` : "Sin documento"}</small></span></button><span className="directory-plan" data-label="Plan actual">{member.plan}</span><span className={`directory-status ${statusTone(member.status)}`} data-label="Estado"><i />{member.status}</span><span className="directory-visit" data-label="Última visita">{member.lastVisit}</span>{canManage ? <button type="button" className="directory-action" disabled={isPending} onClick={() => toggleMember(member.id)} aria-label={`${member.isEnabled ? "Desactivar" : "Activar"} a ${member.name}`}>{member.isEnabled ? <UserRoundX size={16} /> : <UserRoundCheck size={16} />}{member.isEnabled ? "Desactivar" : "Activar"}</button> : <span className="directory-action-spacer" />}{selected === member.id && <div className="member-detail"><span><small>Documento</small><strong>{member.documentNumber || "Sin documento"}</strong></span><span><small>Membresía</small><strong>{member.plan}</strong></span><span><small>Actividad reciente</small><strong>{member.lastVisit}</strong></span><label className="member-phone-edit"><small>WhatsApp</small><input type="tel" aria-label={`WhatsApp de ${member.name}`} value={phone} onChange={event => setPhone(event.target.value)} placeholder="+51 987 654 321" disabled={!canManage} /></label><label className="member-phone-edit"><small>Fecha de nacimiento</small><input type="date" aria-label={`Fecha de nacimiento de ${member.name}`} max={new Date().toISOString().slice(0, 10)} value={birthDate} onChange={event => setBirthDate(event.target.value)} disabled={!canManage} /></label><label className="member-phone-edit"><small>Correo electrónico</small><input type="email" aria-label={`Correo electrónico de ${member.name}`} maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="socio@correo.com" disabled={!canManage} /></label>{canManage && <button type="button" disabled={isPending} onClick={() => saveProfile(member.id)}>Guardar datos</button>}<button type="button" onClick={() => setSelected(null)}>Cerrar detalle <ArrowUpRight size={13} /></button><MemberPortalAccess memberId={member.id} memberName={member.name} portal={member.portal} canManage={canManage} /></div>}</div>)}{pageData.total === 0 && <div className="directory-empty">No encontramos miembros con esos criterios.</div>}</div>
      <Pagination page={pageData.page} pageCount={pageData.pageCount} total={pageData.total} pageSize={pageData.pageSize} onPageChange={setPage} onPageSizeChange={pageSize => patch({ pageSize })} noun="miembros" />
    </div>
  </section>
}
