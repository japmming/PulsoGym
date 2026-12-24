'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Camera, Check, ChevronRight, Clock3, Search, ShieldAlert, X } from 'lucide-react'
import { listCheckinMembers, listCheckinRecords, recordCheckin, type CheckinMember, type CheckinRecord, type CheckinRosterQuery } from '@/app/actions/checkins'
import Pagination, { TableSort, paginate, type SortOption } from '@/components/pagination'
import { usePagedTable } from '@/components/use-paged-table'
import { buildTableResult, type TableResult } from '@/lib/pagination'
import { useDialogA11y } from '@/lib/use-dialog-a11y'

type Props = {
  initialMembers: CheckinMember[]
  initialRecords: CheckinRecord[]
  initialRoster?: TableResult<CheckinMember>
  initialRecent?: TableResult<CheckinRecord>
  timeZone?: string
  compact?: boolean
}

const ROSTER_SORT_OPTIONS: readonly SortOption[] = [
  { value: 'name', label: 'Nombre' },
  { value: 'status', label: 'Estado' },
  { value: 'endsOn', label: 'Vencimiento' },
]

const searchStatusLabels: Record<CheckinMember['status'], string> = {
  active: 'VIGENTE',
  upcoming: 'AÚN NO VIGENTE',
  paused: 'CONGELADA',
  cancelled: 'CANCELADA',
  inactive: 'INACTIVO',
  expired: 'VENCIDA',
}
const rosterStatusLabels: Record<CheckinMember['status'], string> = {
  active: 'Vigente',
  upcoming: 'Por iniciar',
  paused: 'Congelada',
  cancelled: 'Cancelada',
  inactive: 'Inactivo',
  expired: 'Vencida',
}

function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() }

export default function CheckinPanel({ initialMembers, initialRecords, initialRoster, initialRecent, timeZone = 'America/Lima', compact = false }: Props) {
  const [members] = useState(initialMembers)
  const [records, setRecords] = useState(initialRecords)
  const rosterInitial = initialRoster ?? buildTableResult(initialMembers.slice(0, 10), initialMembers.length, { page: 1, pageSize: 10, offset: 0, sort: 'name', direction: 'asc', search: '' })
  const recentInitial = initialRecent ?? buildTableResult(initialRecords.slice(0, 10), initialRecords.length, { page: 1, pageSize: 10, offset: 0, sort: 'checkedAt', direction: 'desc', search: '' })
  const {
    result: rosterPageData,
    query: rosterQuery,
    pending: rosterPending,
    patch: patchRoster,
    setPage: setRosterPage,
    setSort: setRosterSort,
    reload: reloadRoster,
  } = usePagedTable<CheckinMember, CheckinRosterQuery>(rosterInitial, listCheckinMembers, { page: 1, pageSize: rosterInitial.pageSize, sort: 'name', direction: 'asc', search: '', status: '' })
  const {
    result: recentServerPage,
    patch: patchRecent,
    setPage: setRecentPage,
    reload: reloadRecent,
  } = usePagedTable<CheckinRecord, { page: number; pageSize: number; sort: string; direction: 'asc' | 'desc'; search: string }>(recentInitial, listCheckinRecords, { page: 1, pageSize: recentInitial.pageSize, sort: 'checkedAt', direction: 'desc', search: '' })
  const query = rosterQuery.search ?? ''
  function setQuery(value: string) {
    patchRoster({ search: value })
    patchRecent({ search: value })
  }
  const [selected, setSelected] = useState<CheckinMember | null>(null)
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const busyRef = useRef(false)
  const activeMembers = members.filter(member => member.status === 'active' && !member.hasPendingPayment)
  const filtered = useMemo(() => query.trim() ? members.filter(member => `${member.name} ${member.planName}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).slice(0, 6) : [], [members, query])
  const recentPageData = compact ? paginate(records, 1, 3) : recentServerPage
  const dateTime = useMemo(() => new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone }), [timeZone])
  const today = useMemo(() => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date()), [timeZone])

  async function check(membershipId: string) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setNotice(null)
    try {
      const record = await recordCheckin(membershipId)
      setRecords(current => [record, ...current.filter(item => item.id !== record.id)].slice(0, 20))
      reloadRecent()
      reloadRoster()
      setNotice({ text: `${record.memberName} · acceso autorizado`, ok: true })
      setSelected(null)
      setQuery('')
      setCameraOpen(false)
    } catch (cause) {
      setNotice({ text: cause instanceof Error ? cause.message : 'No se pudo registrar la entrada', ok: false })
      setCameraOpen(false)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!cameraOpen) return
    let disposed = false
    let started = false
    let scanner: { stop: () => Promise<void>; clear: () => void } | null = null
    async function startCamera() {
      try {
        const { Html5Qrcode } = await import('html5-qrcode')
        if (disposed) return
        const activeScanner = new Html5Qrcode('pulso-qr-reader')
        scanner = activeScanner
        await activeScanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 230, height: 230 } }, text => {
          const id = text.startsWith('pulso:') ? text.slice(6) : text
          void check(id)
        }, () => undefined)
        started = true
        if (disposed) {
          await Promise.resolve(activeScanner.stop()).catch(() => undefined)
          activeScanner.clear()
          scanner = null
        }
      } catch {
        if (!disposed) setCameraError('No fue posible iniciar la cámara. Revisa el permiso del navegador o registra la entrada con la búsqueda manual.')
      }
    }
    void startCamera()
    return () => {
      disposed = true
      if (scanner && started) void Promise.resolve(scanner.stop()).catch(() => undefined).finally(() => scanner?.clear())
      else scanner?.clear()
    }
  }, [cameraOpen])

  function selectMember(member: CheckinMember) {
    setSelected(member)
    setQuery(member.name)
    setNotice(null)
  }

  const cameraDialogRef = useRef<HTMLElement>(null)
  const closeCamera = () => setCameraOpen(false)
  useDialogA11y(cameraOpen, cameraDialogRef, closeCamera)

  const body = <>
    <div className="checkin-top"><div><div className="eyebrow">RECEPCIÓN <span className="live-dot" /></div><h2 id="checkin-title">Check-in rápido</h2></div><button type="button" className="icon-button scanner-button" aria-label="Escanear código QR" title="Escanear código QR" onClick={() => { setCameraError(''); setCameraOpen(true) }}><Camera size={17} /></button></div>
    <p className="checkin-copy">Busca un socio o escanea su pase QR. Validamos vigencia y pagos antes de autorizar el ingreso.</p>
    <div className="checkin-search-wrap">
      <label className="search-box"><Search size={17} /><input value={query} onChange={event => { setQuery(event.target.value); setSelected(null); setNotice(null) }} placeholder="Nombre del socio" aria-label="Buscar socio por nombre" /><kbd>⌘ F</kbd></label>
      {filtered.length > 0 && !selected && <div className="search-results" role="listbox" aria-label="Membresías encontradas">{filtered.map(member => <button key={member.id} className="search-result" role="option" aria-selected={false} onClick={() => selectMember(member)}><span className="member-avatar avatar-small peach">{initials(member.name)}</span><span><strong>{member.name}</strong><small>{member.planName}</small></span><span className={member.status === 'active' && !member.hasPendingPayment ? 'mini-active' : 'mini-expired'}>{member.hasPendingPayment ? 'PAGO PENDIENTE' : searchStatusLabels[member.status]}</span></button>)}</div>}
    </div>
    {selected && <div className="selected-member"><span className="member-avatar peach">{initials(selected.name)}</span><span><strong>{selected.name}</strong><small>{selected.planName} · {selected.hasPendingPayment ? 'pago pendiente' : selected.status === 'active' ? `vence ${selected.endsOn}` : rosterStatusLabels[selected.status].toLowerCase()}</small></span><button type="button" aria-label="Quitar socio seleccionado" onClick={() => { setSelected(null); setQuery('') }}><X size={15} /></button></div>}
    <button type="button" className="checkin-submit" disabled={!selected || selected.status !== 'active' || selected.hasPendingPayment || busy} onClick={() => selected && void check(selected.id)}>{selected?.status !== 'active' ? <><ShieldAlert size={17} /> Revisar vigencia</> : selected?.hasPendingPayment ? <><ShieldAlert size={17} /> Revisar pago pendiente</> : <><Check size={17} />{busy ? 'Validando…' : 'Registrar entrada'}</>}</button>
    {notice && <div className={`checkin-feedback ${notice.ok ? 'feedback-ok' : 'feedback-error'}`} role="status"><span>{notice.ok ? <Check size={16} /> : <ShieldAlert size={16} />}</span><div><strong>{notice.ok ? 'Entrada registrada' : 'Acceso no autorizado'}</strong><small>{notice.text}</small></div><button type="button" aria-label="Cerrar aviso" onClick={() => setNotice(null)}><X size={14} /></button></div>}
    <div className="checkin-divider"><span>ACTIVIDAD RECIENTE</span>{compact && <span className="checkin-active-count">{records.length}</span>}</div>
    <div className="recent-checkins">{recentPageData.items.map(record => <div className="recent-row" key={record.id}><span className="member-avatar avatar-small mint">{initials(record.memberName)}</span><span className="recent-name"><strong>{record.memberName}</strong><small>{dateTime.format(new Date(record.checkedAt))}</small></span><span className="checkin-mark mark-new"><Check size={13} /></span></div>)}{records.length === 0 && <p className="checkin-empty">Las entradas registradas aparecerán aquí.</p>}</div>
    {!compact && <Pagination page={recentPageData.page} pageCount={recentPageData.pageCount} total={recentPageData.total} pageSize={recentServerPage.pageSize} onPageChange={setRecentPage} onPageSizeChange={pageSize => patchRecent({ pageSize })} noun="entradas" />}
    {cameraOpen && <div className="checkin-camera-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeCamera() }}><section className="checkin-camera-dialog" role="dialog" aria-modal="true" aria-labelledby="camera-title" ref={cameraDialogRef} tabIndex={-1}><div className="checkin-camera-heading"><div><div className="eyebrow">ESCÁNER DE PASE</div><h3 id="camera-title">Escanea el código QR</h3></div><button className="icon-button" aria-label="Cerrar escáner" onClick={closeCamera}><X size={18} /></button></div><div id="pulso-qr-reader" className="checkin-camera-view" />{cameraError && <p className="checkin-camera-error" role="alert">{cameraError}</p>}<p className="checkin-camera-help">Apunta la cámara hacia el código QR del socio. También puedes usar la búsqueda manual.</p><button className="filter-button checkin-camera-close" onClick={closeCamera}>Cerrar cámara</button></section></div>}
  </>

  if (compact) return <section className="checkin-card" aria-labelledby="checkin-title">{body}</section>
  return <div className="checkin-management"><div className="member-page-heading"><div><div className="eyebrow">CONTROL DE ACCESO</div><h1>Check-in</h1><p>Valida membresías, revisa pagos y registra visitas en tiempo real.</p></div><button type="button" className="add-member-button" onClick={() => { setCameraError(''); setCameraOpen(true) }}><Camera size={16} /> Escanear pase QR</button></div><div className="class-schedule-stats"><article className="surface member-stat"><span>Socios con acceso vigente</span><strong>{activeMembers.length}</strong><small>Sin pagos pendientes</small></article><article className="surface member-stat"><span>Entradas de hoy</span><strong>{records.filter(record => record.localDate === today).length}</strong><small>Registradas en el sistema</small></article><article className="surface member-stat"><span>Requieren revisión</span><strong>{members.filter(member => member.status !== 'active' || member.hasPendingPayment).length}</strong><small>Vigencia o pago pendiente</small></article></div><div className="checkin-management-grid"><section className="surface checkin-management-card">{body}</section><section className="surface members-card checkin-roster"><div className="section-head"><div><div className="eyebrow">MEMBRESÍAS</div><h2>Estado de acceso</h2></div><span className="nav-count">{members.length}</span></div><label className="directory-search"><Search size={16} /><input aria-label="Filtrar membresías" placeholder="Filtrar por socio o plan" value={query} onChange={event => { setQuery(event.target.value); setSelected(null) }} /></label><div className="checkin-roster-tools"><label className="ledger-status"><span className="sr-only">Filtrar por estado</span><select value={rosterQuery.status || 'Todos'} onChange={event => patchRoster({ status: event.target.value })}><option value="Todos">Todos</option><option value="active">Vigentes</option><option value="expired">Vencidas</option><option value="upcoming">Por iniciar</option><option value="paused">Congeladas</option></select></label><TableSort value={rosterQuery.sort ?? 'name'} direction={rosterQuery.direction === 'desc' ? 'desc' : 'asc'} options={ROSTER_SORT_OPTIONS} onChange={({ value, direction }) => setRosterSort(value, direction)} /></div><div className="checkin-roster-list" aria-busy={rosterPending}>{rosterPageData.items.map(member => <button type="button" className="checkin-roster-row" key={member.id} onClick={() => { selectMember(member); document.getElementById('checkin-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}><span className="member-avatar avatar-small peach">{initials(member.name)}</span><span className="recent-name"><strong>{member.name}</strong><small>{member.planName} · {member.endsOn}</small></span><span className={`directory-status ${member.status === 'active' && !member.hasPendingPayment ? 'status-active' : 'status-expired'}`}><i />{member.hasPendingPayment ? 'Pago pendiente' : rosterStatusLabels[member.status]}</span><ChevronRight size={15} /></button>)}{members.length === 0 && <div className="directory-empty">Asigna un plan a un socio para emitir su pase QR.</div>}</div><Pagination page={rosterPageData.page} pageCount={rosterPageData.pageCount} total={rosterPageData.total} pageSize={rosterPageData.pageSize} onPageChange={setRosterPage} onPageSizeChange={pageSize => patchRoster({ pageSize })} noun="membresías" /></section></div></div>
}
