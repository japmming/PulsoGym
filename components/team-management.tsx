"use client"

import { useState, useTransition, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { Check, ChevronDown, MailPlus, Search, ShieldCheck, UserPlus, Users, X } from "lucide-react"
import {
  addTeamMemberByEmail,
  listTeamMembers,
  updateTeamMemberAccess,
  type TeamCounts,
  type TeamMemberRecord,
  type TeamTableQuery,
} from "@/app/actions/team"
import {
  ASSIGNABLE_PERMISSIONS,
  PERMISSION_META,
  STAFF_DEFAULT_PERMISSIONS,
  roleLabel,
  type Permission,
} from "@/lib/permissions"
import Pagination, { TableSort, type SortOption } from "@/components/pagination"
import { usePagedTable } from "@/components/use-paged-table"
import type { TableResult } from "@/lib/pagination"

const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'createdAt', label: 'Más recientes' },
  { value: 'name', label: 'Nombre' },
  { value: 'role', label: 'Rol' },
]

type Draft = {
  role: "gym_admin" | "staff"
  isActive: boolean
  permissions: Permission[]
}

const groups = [...new Set(ASSIGNABLE_PERMISSIONS.map(permission => PERMISSION_META[permission].group))]

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? "").join("").toUpperCase()
}

export default function TeamManagement({ initialTable, counts }: { initialTable: TableResult<TeamMemberRecord>; counts: TeamCounts }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [showInvite, setShowInvite] = useState(false)
  const [email, setEmail] = useState("")
  const [editing, setEditing] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const {
    result: pageData,
    query,
    pending,
    patch,
    setPage,
    setSort,
    reload,
  } = usePagedTable<TeamMemberRecord, TeamTableQuery>(initialTable, listTeamMembers, { page: 1, pageSize: initialTable.pageSize, sort: 'createdAt', direction: 'desc', search: '', role: '' })

  function beginEdit(member: TeamMemberRecord) {
    setError("")
    setNotice("")
    setEditing(member.id)
    setDrafts(current => ({
      ...current,
      [member.id]: {
        role: member.role,
        isActive: member.isActive,
        permissions: (member.role === "gym_admin" ? STAFF_DEFAULT_PERMISSIONS : member.permissions)
          .filter(permission => permission !== "dashboard.view"),
      },
    }))
  }

  function updateDraft(memberId: string, patch: Partial<Draft>) {
    setDrafts(current => ({ ...current, [memberId]: { ...current[memberId], ...patch } }))
  }

  function togglePermission(memberId: string, permission: Permission) {
    const draft = drafts[memberId]
    if (!draft) return
    const exists = draft.permissions.includes(permission)
    updateDraft(memberId, {
      permissions: exists
        ? draft.permissions.filter(item => item !== permission)
        : [...draft.permissions, permission],
    })
  }

  function saveMember(member: TeamMemberRecord) {
    const draft = drafts[member.id]
    if (!draft) return
    setError("")
    setNotice("")
    startTransition(async () => {
      try {
        await updateTeamMemberAccess(member.id, {
          role: draft.role,
          isActive: draft.isActive,
          permissions: draft.role === "staff" ? draft.permissions : null,
        })
        setEditing(null)
        setNotice(`Accesos de ${member.name} actualizados.`)
        reload()
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "No se pudieron guardar los accesos.")
      }
    })
  }

  function toggleActive(member: TeamMemberRecord) {
    setError("")
    setNotice("")
    startTransition(async () => {
      try {
        await updateTeamMemberAccess(member.id, {
          role: member.role,
          isActive: !member.isActive,
          permissions: member.role === "staff"
            ? member.permissions.filter(permission => permission !== "dashboard.view")
            : null,
        })
        setNotice(`${member.name} ${member.isActive ? "quedó desactivado" : "volvió a estar activo"}.`)
        reload()
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "No se pudo actualizar el estado.")
      }
    })
  }

  function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError("")
    setNotice("")
    startTransition(async () => {
      try {
        const invited = await addTeamMemberByEmail({ email })
        setEmail("")
        setShowInvite(false)
        setNotice(`${invited.name} se unió al equipo con accesos operativos.`)
        reload()
        router.refresh()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "No se pudo agregar al equipo.")
      }
    })
  }

  return <section className="member-management team-management" aria-labelledby="team-title">
    <div className="member-page-heading">
      <div>
        <div className="eyebrow">PERSONAS Y PERMISOS</div>
        <h1 id="team-title">Equipo del gimnasio</h1>
        <p>Define quién opera recepción, clases, finanzas y configuración.</p>
      </div>
      <button type="button" className="add-member-button" onClick={() => { setShowInvite(value => !value); setError(""); setNotice("") }}>
        {showInvite ? <X size={16} /> : <UserPlus size={16} />}
        {showInvite ? "Cerrar" : "Agregar al equipo"}
      </button>
    </div>

    <div className="member-stats team-stats">
      <article className="surface member-stat"><span>Miembros del equipo</span><strong>{counts.total}</strong><small>Con acceso al panel</small></article>
      <article className="surface member-stat"><span>Administradores</span><strong>{counts.admins}</strong><small>Acceso total</small></article>
      <article className="surface member-stat"><span>Operación</span><strong>{counts.staff}</strong><small>Accesos configurables</small></article>
    </div>

    {notice && <div className="class-notice" role="status"><Check size={15} />{notice}<button type="button" aria-label="Cerrar aviso" onClick={() => setNotice("")}><X size={14} /></button></div>}
    {error && <div className="member-error" role="alert">{error}</div>}

    {showInvite && <form className="surface member-form team-invite-form" onSubmit={inviteMember}>
      <div className="member-form-heading">
        <div><strong>Agregar a una persona</strong><small>Debe tener una cuenta creada con ese correo en Pulso.</small></div>
        <button type="button" className="icon-button" aria-label="Cerrar formulario" onClick={() => setShowInvite(false)}><X size={16} /></button>
      </div>
      <label htmlFor="team-invite-email">Correo electrónico
        <input id="team-invite-email" name="email" type="email" autoComplete="email" aria-label="Correo electrónico" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="equipo@gimnasio.com" />
      </label>
      <button type="submit" className="add-member-button" disabled={isPending}>
        <MailPlus size={15} />{isPending ? "Agregando…" : "Agregar con acceso operativo"}
      </button>
    </form>}

    <div className="surface team-directory">
      <div className="team-directory-head">
        <div><div className="eyebrow">CONTROL DE ACCESO</div><h2>Miembros y permisos</h2></div>
        <span className="team-security-note"><ShieldCheck size={14} />Los administradores conservan acceso total</span>
      </div>
      <div className="team-directory-tools">
        <label className="directory-search"><Search size={15} /><input aria-label="Buscar en el equipo" placeholder="Nombre o correo" value={query.search ?? ''} onChange={event => patch({ search: event.target.value })} /></label>
        <label className="ledger-status"><span className="sr-only">Filtrar por rol</span><select value={query.role || 'Todos'} onChange={event => patch({ role: event.target.value })}><option value="Todos">Todos los roles</option><option value="gym_admin">Administradores</option><option value="staff">Operación</option></select><ChevronDown size={13} /></label>
        <TableSort value={query.sort ?? 'createdAt'} direction={query.direction === 'desc' ? 'desc' : 'asc'} options={SORT_OPTIONS} onChange={({ value, direction }) => setSort(value, direction)} />
      </div>

      <div className="team-list" aria-busy={pending}>
        {pageData.items.map(member => {
          const draft = drafts[member.id]
          const isEditing = editing === member.id
          return <article className={`team-row ${member.isActive ? "" : "team-row-inactive"}`} key={member.id}>
            <div className="team-row-main">
              <span className="member-avatar blue team-avatar">{initials(member.name)}</span>
              <span className="team-identity">
                <strong>{member.name}{member.isSelf && <em>Tú</em>}</strong>
                <small>{member.email}</small>
              </span>
              <span className={`team-role ${member.role === "gym_admin" ? "team-role-admin" : ""}`}>{roleLabel(member.role)}</span>
              <span className={`directory-status ${member.isActive ? "status-active" : "status-expired"}`}><i />{member.isActive ? "Activo" : "Inactivo"}</span>
              <span className="team-action-group">
                {member.isSelf
                  ? <span className="team-self-note">Tu cuenta</span>
                  : <>
                    <button type="button" className="filter-button" onClick={() => isEditing ? setEditing(null) : beginEdit(member)}>
                      {isEditing ? "Cerrar" : member.role === "gym_admin" ? "Rol" : "Accesos"}
                    </button>
                    <button type="button" className="team-status-button" disabled={isPending} onClick={() => toggleActive(member)}>
                      {member.isActive ? "Desactivar" : "Activar"}
                    </button>
                  </>}
              </span>
            </div>

            {isEditing && draft && <div className="team-editor">
              <div className="team-editor-top">
                <label>Rol
                  <select value={draft.role} onChange={event => updateDraft(member.id, { role: event.target.value as Draft["role"] })}>
                    <option value="staff">Equipo · accesos configurables</option>
                    <option value="gym_admin">Administrador · acceso total</option>
                  </select>
                </label>
                <label className="team-active-toggle">
                  <input type="checkbox" checked={draft.isActive} onChange={event => updateDraft(member.id, { isActive: event.target.checked })} />
                  Cuenta activa
                </label>
              </div>

              {draft.role === "gym_admin"
                ? <p className="team-admin-note"><ShieldCheck size={15} />Los administradores pueden ver y cambiar todo, incluido el equipo.</p>
                : <div className="team-permissions">
                  {groups.map(group => <fieldset key={group}>
                    <legend>{group}</legend>
                    <div className="team-permission-grid">
                      {ASSIGNABLE_PERMISSIONS.filter(permission => PERMISSION_META[permission].group === group).map(permission => <label className="team-permission" key={permission}>
                        <input
                          type="checkbox"
                          checked={draft.permissions.includes(permission)}
                          onChange={() => togglePermission(member.id, permission)}
                        />
                        <span><strong>{PERMISSION_META[permission].label}</strong><small>{PERMISSION_META[permission].description}</small></span>
                      </label>)}
                    </div>
                  </fieldset>)}
                </div>}

              <div className="team-editor-footer">
                <span><Users size={14} />Los cambios se registran en la auditoría del gimnasio.</span>
                <div>
                  <button type="button" className="filter-button" onClick={() => setEditing(null)}>Cancelar</button>
                  <button type="button" className="add-member-button" disabled={isPending} onClick={() => saveMember(member)}>
                    <Check size={15} />{isPending ? "Guardando…" : "Guardar cambios"}
                  </button>
                </div>
              </div>
            </div>}
          </article>
        })}
      </div>
      <Pagination page={pageData.page} pageCount={pageData.pageCount} total={pageData.total} pageSize={pageData.pageSize} onPageChange={setPage} onPageSizeChange={pageSize => patch({ pageSize })} noun="personas" />
    </div>
  </section>
}
