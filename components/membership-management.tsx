'use client'

import { useState, type FormEvent } from 'react'
import { Ban, CalendarClock, Check, ChevronDown, Clock3, Plus, RefreshCw, Search, Settings2, Users, X } from 'lucide-react'
import {
  assignMembership,
  cancelMembership,
  createMembershipPlan,
  getMembershipData,
  listAssignments,
  pauseMembership,
  renewMembership,
  resumeMembership,
  toggleMembershipPlan,
  updateMembershipPlan,
  type AssignmentCounts,
  type MemberMembership,
  type MembershipPlan,
  type MembershipTableQuery,
} from '@/app/actions/memberships'
import MemberPass from '@/components/member-pass'
import { dayAfterIso } from '@/lib/membership-cycle'
import type { GymMemberRecord } from '@/app/actions/gym-members'
import type { PaymentMethod } from '@/lib/payment-types'
import Pagination, { TableSort, type SortOption } from '@/components/pagination'
import { usePagedTable } from '@/components/use-paged-table'
import type { TableResult } from '@/lib/pagination'

type Props = {
  initialPlans: MembershipPlan[]
  initialAssignments: TableResult<MemberMembership>
  assignmentCounts: AssignmentCounts
  members: GymMemberRecord[]
  timeZone?: string
  canAssign?: boolean
  canManagePlans?: boolean
}

type Panel = { id: string; mode: 'renew' | 'pause' | 'cancel' } | null

const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' })
const initialPlanForm = { name: '', description: '', price: '', durationDays: '30', classCredits: '' }
const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'createdAt', label: 'Más recientes' },
  { value: 'memberName', label: 'Socio' },
  { value: 'endsOn', label: 'Vencimiento' },
  { value: 'startsOn', label: 'Inicio' },
  { value: 'status', label: 'Estado' },
]

const methodLabels: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  yape: 'Yape / Plin',
  transfer: 'Transferencia',
  card: 'Tarjeta',
}

function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${value}T12:00:00Z`))
}

function daysLeft(endsOn: string, today: string) {
  const end = new Date(`${endsOn}T12:00:00Z`).getTime()
  const now = new Date(`${today}T12:00:00Z`).getTime()
  return Math.max(0, Math.round((end - now) / 86_400_000))
}

function assignmentState(item: MemberMembership, today: string) {
  if (item.status === 'cancelled') {
    return { label: 'Finalizada', tone: 'state-cancelled', detail: item.cancelReason ? `Motivo: ${item.cancelReason}` : 'Cancelada por el gimnasio' }
  }
  if (item.status === 'paused') {
    return { label: 'Congelada', tone: 'state-paused', detail: item.pausedOn ? `Desde ${formatDate(item.pausedOn)}${item.pausedUntil ? ` hasta ${formatDate(item.pausedUntil)}` : ''}` : 'Pausa sin fecha de retorno' }
  }
  if (item.endsOn < today) return { label: 'Vencida', tone: 'state-expired', detail: 'Requiere renovación' }
  if (item.startsOn > today) return { label: 'Programada', tone: 'state-upcoming', detail: `Inicia ${formatDate(item.startsOn)}` }
  return { label: 'Activa', tone: 'state-active', detail: `${daysLeft(item.endsOn, today)} días restantes` }
}

export default function MembershipManagement({
  initialPlans,
  initialAssignments,
  assignmentCounts,
  members,
  timeZone = 'America/Lima',
  canAssign = true,
  canManagePlans = true,
}: Props) {
  const today = todayIn(timeZone)
  const [plans, setPlans] = useState(initialPlans)
  const {
    result: assignmentPageData,
    query: assignmentQuery,
    pending: assignmentsPending,
    patch: patchAssignment,
    setPage: setAssignmentPage,
    setSort: setAssignmentSort,
    reload: reloadAssignments,
  } = usePagedTable<MemberMembership, MembershipTableQuery>(initialAssignments, listAssignments, { page: 1, pageSize: initialAssignments.pageSize, sort: 'createdAt', direction: 'desc', search: '', status: '' })
  const [showPlanForm, setShowPlanForm] = useState(false)
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null)
  const [showAssign, setShowAssign] = useState(false)
  const [planForm, setPlanForm] = useState(initialPlanForm)
  const [assignment, setAssignment] = useState({ memberId: '', planId: '', startsOn: today })
  const [panel, setPanel] = useState<Panel>(null)
  const [renewForm, setRenewForm] = useState({ planId: '', startsOn: '', method: 'cash' as PaymentMethod, status: 'paid' as 'paid' | 'pending' })
  const [pauseUntil, setPauseUntil] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [changingPlanId, setChangingPlanId] = useState<string | null>(null)
  const activePlans = plans.filter(plan => plan.isActive)

  function resetFeedback() {
    setError('')
    setNotice('')
  }

  function openCreatePlan() {
    resetFeedback()
    setEditingPlanId(null)
    setPlanForm(initialPlanForm)
    setShowPlanForm(true)
    setShowAssign(false)
    setPanel(null)
  }

  function openEditPlan(plan: MembershipPlan) {
    resetFeedback()
    setEditingPlanId(plan.id)
    setPlanForm({
      name: plan.name,
      description: plan.description,
      price: String(plan.price),
      durationDays: String(plan.durationDays),
      classCredits: plan.classCredits ? String(plan.classCredits) : '',
    })
    setShowPlanForm(true)
    setShowAssign(false)
    setPanel(null)
  }

  async function reload() {
    const data = await getMembershipData()
    setPlans(data.plans)
    reloadAssignments()
  }

  async function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    resetFeedback()
    try {
      const payload = {
        name: planForm.name,
        description: planForm.description,
        price: Number(planForm.price),
        durationDays: Number(planForm.durationDays),
        classCredits: planForm.classCredits ? Number(planForm.classCredits) : null,
      }
      if (editingPlanId) {
        await updateMembershipPlan({ ...payload, id: editingPlanId })
        setNotice('Plan actualizado. Las membresías vigentes conservan sus fechas.')
      } else {
        await createMembershipPlan(payload)
        setNotice('Plan creado y disponible para asignar.')
      }
      await reload()
      setPlanForm(initialPlanForm)
      setEditingPlanId(null)
      setShowPlanForm(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el plan')
    } finally {
      setSaving(false)
    }
  }

  async function submitAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    resetFeedback()
    try {
      await assignMembership(assignment)
      await reload()
      setAssignment({ memberId: '', planId: '', startsOn: today })
      setShowAssign(false)
      setNotice('Membresía asignada. Si el socio tenía días vigentes, se respetaron.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo asignar la membresía')
    } finally {
      setSaving(false)
    }
  }

  async function toggle(plan: MembershipPlan) {
    resetFeedback()
    setChangingPlanId(plan.id)
    try {
      const updated = await toggleMembershipPlan(plan.id)
      setPlans(current => current.map(item => item.id === plan.id ? updated : item))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar el plan')
    } finally {
      setChangingPlanId(null)
    }
  }

  function openRenew(item: MemberMembership) {
    resetFeedback()
    if (!item.memberId) {
      setError('Este registro no está vinculado a un socio. Usa "Asignar socio" para registrar una membresía con identidad.')
      return
    }
    const currentPlanAvailable = activePlans.some(plan => plan.id === item.planId)
    setRenewForm({
      planId: currentPlanAvailable ? item.planId : activePlans[0]?.id ?? '',
      startsOn: '',
      method: 'cash',
      status: 'paid',
    })
    setPanel({ id: item.id, mode: 'renew' })
  }

  function openPause(item: MemberMembership) {
    resetFeedback()
    setPauseUntil('')
    setPanel({ id: item.id, mode: 'pause' })
  }

  function openCancel(item: MemberMembership) {
    resetFeedback()
    setCancelReason('')
    setPanel({ id: item.id, mode: 'cancel' })
  }

  async function submitRenewal(event: FormEvent<HTMLFormElement>, item: MemberMembership) {
    event.preventDefault()
    if (!item.memberId) return
    setSaving(true)
    resetFeedback()
    try {
      const result = await renewMembership({
        memberId: item.memberId,
        planId: renewForm.planId,
        startsOn: renewForm.startsOn || undefined,
        method: renewForm.method,
        status: renewForm.status,
      })
      setNotice(result.status === 'paid'
        ? `Renovación registrada: ${formatDate(result.startsOn)} → ${formatDate(result.endsOn)}${result.previousEndsOn ? `. Antes vencía el ${formatDate(result.previousEndsOn)}` : ''}.`
        : `Cobro pendiente registrado. La membresía cubrirá del ${formatDate(result.startsOn)} al ${formatDate(result.endsOn)} cuando se confirme el pago.`)
      await reload()
      setPanel(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo renovar la membresía')
    } finally {
      setSaving(false)
    }
  }

  async function submitPause(event: FormEvent<HTMLFormElement>, item: MemberMembership) {
    event.preventDefault()
    setSaving(true)
    resetFeedback()
    try {
      await pauseMembership(item.id, pauseUntil || null)
      setNotice(`Membresía congelada. Los días de pausa se devolverán al reactivarla.`)
      await reload()
      setPanel(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo congelar la membresía')
    } finally {
      setSaving(false)
    }
  }

  async function submitCancel(event: FormEvent<HTMLFormElement>, item: MemberMembership) {
    event.preventDefault()
    setSaving(true)
    resetFeedback()
    try {
      await cancelMembership(item.id, cancelReason)
      setNotice('Membresía cancelada. El historial se conserva para auditoría.')
      await reload()
      setPanel(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cancelar la membresía')
    } finally {
      setSaving(false)
    }
  }

  async function resume(item: MemberMembership) {
    setSaving(true)
    resetFeedback()
    try {
      const result = await resumeMembership(item.id)
      setNotice(`Membresía reactivada. Se devolvieron ${result.extendedDays} día(s): nueva fecha de vencimiento ${formatDate(result.endsOn)}.`)
      await reload()
      setPanel(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo reactivar la membresía')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="membership-management">
      <div className="member-page-heading">
        <div>
          <div className="eyebrow">OFERTA DEL GIMNASIO</div>
          <h1>Membresías y planes</h1>
          <p>Define tus planes, renueva sin perder días y controla congelamientos y cancelaciones.</p>
        </div>
        <div className="member-heading-actions">
          {canAssign && (
            <button type="button" className="filter-button" onClick={() => { resetFeedback(); setShowAssign(value => !value); setShowPlanForm(false); setPanel(null) }}>
              <Users size={15} /> Asignar socio
            </button>
          )}
          {canManagePlans && (
            <button type="button" className="add-member-button" onClick={() => { if (showPlanForm && !editingPlanId) { setShowPlanForm(false) } else { openCreatePlan() } }}>
              {showPlanForm && !editingPlanId ? <X size={16} /> : <Plus size={16} />}
              {showPlanForm && !editingPlanId ? 'Cancelar' : 'Crear plan'}
            </button>
          )}
        </div>
      </div>

      {notice && <div className="class-notice" role="status"><Check size={15} />{notice}<button type="button" aria-label="Cerrar aviso" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {error && <div className="member-error" role="alert">{error}</div>}

      {canManagePlans && showPlanForm && (
        <form className="member-form surface" onSubmit={submitPlan}>
          <div className="member-form-heading">
            <div>
              <strong>{editingPlanId ? 'Editar plan' : 'Nuevo plan'}</strong>
              <small>{editingPlanId ? 'Los cambios aplican a las próximas renovaciones.' : 'Los precios se registran en soles peruanos.'}</small>
            </div>
            <button type="button" className="icon-button" aria-label="Cerrar formulario" onClick={() => { setShowPlanForm(false); setEditingPlanId(null); setPlanForm(initialPlanForm) }}><X size={16} /></button>
          </div>
          <label>Nombre<input required maxLength={80} value={planForm.name} onChange={event => setPlanForm({ ...planForm, name: event.target.value })} placeholder="Ej. Pase total" /></label>
          <label>Descripción<input maxLength={240} value={planForm.description} onChange={event => setPlanForm({ ...planForm, description: event.target.value })} placeholder="Acceso a todas las áreas" /></label>
          <label>Precio (S/)<input required type="number" min="0" max="1000000" step="0.01" value={planForm.price} onChange={event => setPlanForm({ ...planForm, price: event.target.value })} /></label>
          <label>Vigencia (días)<input required type="number" min="1" max="3660" value={planForm.durationDays} onChange={event => setPlanForm({ ...planForm, durationDays: event.target.value })} /></label>
          <label>Créditos de clase (opcional)<input type="number" min="1" max="1000" value={planForm.classCredits} onChange={event => setPlanForm({ ...planForm, classCredits: event.target.value })} placeholder="Sin límite" /></label>
          <button className="class-create-submit" disabled={saving} type="submit">
            <Check size={15} />{saving ? 'Guardando…' : editingPlanId ? 'Guardar cambios' : 'Guardar plan'}
          </button>
        </form>
      )}

      {canAssign && showAssign && (
        <form className="member-form surface" onSubmit={submitAssignment}>
          <div className="member-form-heading">
            <div>
              <strong>Asignar membresía</strong>
              <small>Si el socio aún tiene días vigentes, el nuevo periodo empieza al día siguiente de su vencimiento.</small>
            </div>
            <button type="button" className="icon-button" aria-label="Cerrar formulario" onClick={() => setShowAssign(false)}><X size={16} /></button>
          </div>
          <label>Socio<select required value={assignment.memberId} onChange={event => setAssignment({ ...assignment, memberId: event.target.value })}><option value="">Selecciona un socio</option>{members.filter(member => member.isEnabled).map(member => <option value={member.id} key={member.id}>{member.name}</option>)}</select></label>
          <label>Plan<select required value={assignment.planId} onChange={event => setAssignment({ ...assignment, planId: event.target.value })}><option value="">Selecciona un plan</option>{activePlans.map(plan => <option value={plan.id} key={plan.id}>{plan.name} · {money.format(plan.price)}</option>)}</select></label>
          <label>Fecha de inicio<input required type="date" value={assignment.startsOn} onChange={event => setAssignment({ ...assignment, startsOn: event.target.value })} /></label>
          <button className="class-create-submit" disabled={saving || activePlans.length === 0 || members.every(member => !member.isEnabled)} type="submit">
            <Check size={15} />{saving ? 'Asignando…' : 'Confirmar asignación'}
          </button>
          {members.every(member => !member.isEnabled) && <p className="payment-empty-note" role="status">Registra un socio activo antes de asignar una membresía.</p>}
          {activePlans.length === 0 && <p className="payment-empty-note" role="status">Activa o crea un plan disponible para asignar una membresía.</p>}
        </form>
      )}

      <div className="class-schedule-stats">
        <article className="surface member-stat"><span>Membresías activas</span><strong>{assignmentCounts.active}</strong><small>Con acceso vigente</small></article>
        <article className="surface member-stat"><span>Congeladas</span><strong>{assignmentCounts.paused}</strong><small>Días que se devolverán</small></article>
        <article className="surface member-stat"><span>Vencen en 7 días</span><strong>{assignmentCounts.endingSoon}</strong><small>Listas para renovar</small></article>
      </div>

      <section className="surface members-card">
        <div className="section-head">
          <div>
            <div className="eyebrow">CATÁLOGO</div>
            <h2>Planes del gimnasio</h2>
          </div>
          <span className="nav-count">{plans.length}</span>
        </div>
        {plans.length ? (
          <div className="membership-plan-grid">
            {plans.map(plan => (
              <article className="membership-plan-card" key={plan.id}>
                <div className="membership-plan-top">
                  <span className={`schedule-tag ${plan.isActive ? 'schedule-lime' : 'schedule-peach'}`}>{plan.isActive ? 'ACTIVO' : 'PAUSADO'}</span>
                  {canManagePlans && (
                    <div className="membership-plan-actions">
                      <button className="filter-button" aria-label={`Editar ${plan.name}`} onClick={() => openEditPlan(plan)}><Settings2 size={13} /> Editar</button>
                      <button className="filter-button" disabled={changingPlanId === plan.id} onClick={() => void toggle(plan)}>{changingPlanId === plan.id ? 'Actualizando…' : plan.isActive ? 'Pausar' : 'Activar'}</button>
                    </div>
                  )}
                </div>
                <h3>{plan.name}</h3>
                <p>{plan.description || 'Sin descripción adicional'}</p>
                <strong className="membership-price">{money.format(plan.price)}<small> / {plan.durationDays} días</small></strong>
                <div className="membership-meta"><span><Clock3 size={14} />{plan.classCredits ? `${plan.classCredits} clases` : 'Clases sin límite'}</span></div>
              </article>
            ))}
          </div>
        ) : <div className="directory-empty">Aún no hay planes. Crea el primero para empezar a asignar membresías.</div>}
      </section>

      <section className="surface members-card">
        <div className="section-head">
          <div>
            <div className="eyebrow">HISTORIAL Y RENOVACIONES</div>
            <h2>Membresías de tus socios</h2>
            <p>Renueva, congela o cancela sin salir de esta pantalla.</p>
          </div>
        </div>
        <div className="membership-assignment-tools">
          <label className="directory-search"><Search size={15} /><input aria-label="Buscar membresías" placeholder="Socio o estado" value={assignmentQuery.search ?? ''} onChange={event => patchAssignment({ search: event.target.value })} /></label>
          <label className="ledger-status"><span className="sr-only">Filtrar por estado</span><select value={assignmentQuery.status || 'Todos'} onChange={event => patchAssignment({ status: event.target.value })}><option value="Todos">Todos los estados</option><option value="active">Activas</option><option value="paused">Congeladas</option><option value="cancelled">Finalizadas</option><option value="frozen">Congeladas por sistema</option><option value="expired">Vencidas</option></select><ChevronDown size={13} /></label>
          <TableSort value={assignmentQuery.sort ?? 'createdAt'} direction={assignmentQuery.direction === 'desc' ? 'desc' : 'asc'} options={SORT_OPTIONS} onChange={({ value, direction }) => setAssignmentSort(value, direction)} />
        </div>
        {assignmentPageData.items.length ? (
          <div className="membership-assignment-list" aria-busy={assignmentsPending}>
            <div className="membership-assignment-head">
              <span>SOCIO</span><span>PLAN</span><span>PERIODO</span><span>ESTADO</span><span>ACCIONES</span>
            </div>
            {assignmentPageData.items.map(item => {
              const state = assignmentState(item, today)
              const currentPanel = panel?.id === item.id ? panel.mode : null
              return (
                <div className="membership-assignment-item" key={item.id}>
                  <div className="membership-assignment-row">
                    <span className="member-name-cell">
                      <span className="roster-avatar">{item.memberName.split(' ').map(part => part[0]).slice(0, 2).join('')}</span>
                      <span className="membership-assignment-name">
                        <strong>{item.memberName}</strong>
                        <small>{state.detail}</small>
                      </span>
                    </span>
                    <span className="membership-plan-cell">
                      <span>{plans.find(plan => plan.id === item.planId)?.name ?? 'Plan anterior'}</span>
                      {(state.label === 'Activa' || state.label === 'Programada') && <MemberPass membership={item} />}
                    </span>
                    <span className="membership-period">
                      <CalendarClock size={13} />
                      {formatDate(item.startsOn)} → {formatDate(item.endsOn)}
                    </span>
                    <span className={`membership-state ${state.tone}`}><i />{state.label}</span>
                    <span className="membership-row-actions">
                      {canAssign && item.status === 'active' && (
                        <button type="button" className="membership-action membership-action-primary" disabled={saving || !item.memberId} onClick={() => openRenew(item)}>Renovar</button>
                      )}
                      {canAssign && item.status === 'active' && item.endsOn >= today && (
                        <button type="button" className="membership-action" disabled={saving} onClick={() => openPause(item)}><Clock3 size={12} /> Congelar</button>
                      )}
                      {canAssign && item.status === 'paused' && (
                        <button type="button" className="membership-action membership-action-primary" disabled={saving} onClick={() => void resume(item)}><RefreshCw size={12} /> Reactivar</button>
                      )}
                      {canAssign && (item.status === 'active' || item.status === 'paused') && (
                        <button type="button" className="membership-action membership-action-danger" disabled={saving} onClick={() => openCancel(item)}><Ban size={12} /> Cancelar</button>
                      )}
                      {item.status === 'cancelled' && <span className="membership-row-muted">Sin acciones</span>}
                    </span>
                  </div>

                  {currentPanel === 'renew' && (
                    <form className="membership-panel" onSubmit={event => void submitRenewal(event, item)}>
                      <div className="membership-panel-head">
                        <strong>Renovar a {item.memberName}</strong>
                        <span>Si todavía tiene días, el nuevo periodo empieza el {formatDate(item.endsOn >= today ? dayAfterIso(item.endsOn) : today)}.</span>
                      </div>
                      <label>Plan<select required value={renewForm.planId} onChange={event => setRenewForm({ ...renewForm, planId: event.target.value })}>{activePlans.map(plan => <option value={plan.id} key={plan.id}>{plan.name} · {money.format(plan.price)}</option>)}</select></label>
                      <label>Método de pago<select value={renewForm.method} onChange={event => setRenewForm({ ...renewForm, method: event.target.value as PaymentMethod })}>{(Object.keys(methodLabels) as PaymentMethod[]).map(method => <option value={method} key={method}>{methodLabels[method]}</option>)}</select></label>
                      <label>Estado del cobro<select value={renewForm.status} onChange={event => setRenewForm({ ...renewForm, status: event.target.value as 'paid' | 'pending' })}><option value="paid">Pagado ahora</option><option value="pending">Queda pendiente</option></select></label>
                      <label>Inicio (opcional)<input type="date" value={renewForm.startsOn} onChange={event => setRenewForm({ ...renewForm, startsOn: event.target.value })} /></label>
                      <div className="membership-panel-actions">
                        <button type="button" className="filter-button" onClick={() => setPanel(null)}>Cerrar</button>
                        <button className="add-member-button" disabled={saving || activePlans.length === 0} type="submit">{saving ? 'Renovando…' : 'Confirmar renovación'}</button>
                      </div>
                    </form>
                  )}

                  {currentPanel === 'pause' && (
                    <form className="membership-panel" onSubmit={event => void submitPause(event, item)}>
                      <div className="membership-panel-head">
                        <strong>Congelar membresía</strong>
                        <span>El acceso se bloquea y los días de pausa se suman al vencimiento cuando reactives.</span>
                      </div>
                      <label>Retorno previsto (opcional)<input type="date" min={today} value={pauseUntil} onChange={event => setPauseUntil(event.target.value)} /></label>
                      <div className="membership-panel-actions">
                        <button type="button" className="filter-button" onClick={() => setPanel(null)}>Cerrar</button>
                        <button className="add-member-button" disabled={saving} type="submit">{saving ? 'Congelando…' : 'Confirmar congelamiento'}</button>
                      </div>
                    </form>
                  )}

                  {currentPanel === 'cancel' && (
                    <form className="membership-panel" onSubmit={event => void submitCancel(event, item)}>
                      <div className="membership-panel-head">
                        <strong>Cancelar membresía</strong>
                        <span>Se conserva el historial. Esta acción no reembolsa pagos ya registrados.</span>
                      </div>
                      <label>Motivo (opcional)<input maxLength={240} value={cancelReason} onChange={event => setCancelReason(event.target.value)} placeholder="Ej. cambio de sede" /></label>
                      <div className="membership-panel-actions">
                        <button type="button" className="filter-button" onClick={() => setPanel(null)}>Cerrar</button>
                        <button className="add-member-button membership-danger-button" disabled={saving} type="submit">{saving ? 'Cancelando…' : 'Confirmar cancelación'}</button>
                      </div>
                    </form>
                  )}
                </div>
              )
            })}
            <Pagination page={assignmentPageData.page} pageCount={assignmentPageData.pageCount} total={assignmentPageData.total} pageSize={assignmentPageData.pageSize} onPageChange={setAssignmentPage} onPageSizeChange={pageSize => patchAssignment({ pageSize })} noun="membresías" />
          </div>
        ) : <div className="directory-empty">Las membresías asignadas aparecerán aquí.</div>}
      </section>
    </div>
  )
}
