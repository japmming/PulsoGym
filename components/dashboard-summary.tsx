'use client'

import { useState } from 'react'
import Link from 'next/link'
import LiveCheckinPanel from '@/components/checkin-panel'
import type { CheckinMember, CheckinRecord } from '@/app/actions/checkins'
import type { getDashboardMetrics } from '@/app/actions/dashboard-metrics'
import type { getClassSchedule } from '@/app/actions/classes'
import type { MemberSummary } from '@/app/actions/gym-members'
import type { Permission } from '@/lib/permissions'
import {
  Activity, ArrowDownRight, ArrowUpRight, CalendarDays, ChevronDown, ChevronRight,
  Clock3, CreditCard, Plus, SlidersHorizontal, Sparkles, Users, UserRoundPlus, type LucideIcon,
} from 'lucide-react'

type DashboardMetrics = Awaited<ReturnType<typeof getDashboardMetrics>>
type ClassSchedule = Awaited<ReturnType<typeof getClassSchedule>>
type RecentMember = MemberSummary['recent'][number]

function MemberAvatar({ member, size = 'normal' }: { member: Pick<RecentMember, 'initials' | 'color'>; size?: 'normal' | 'small' }) {
  return <span className={`member-avatar ${member.color} ${size === 'small' ? 'avatar-small' : ''}`}>{member.initials}</span>
}

function AttendanceChart({ metrics }: { metrics: DashboardMetrics }) {
  const currentDays = metrics.attendance.slice(7)
  const previousDays = metrics.attendance.slice(0, 7)
  const maxCount = Math.max(1, ...currentDays.map(day => day.count), ...previousDays.map(day => day.count))
  const changeLabel = `${metrics.attendanceChangePercent > 0 ? '+' : ''}${metrics.attendanceChangePercent.toLocaleString('es-PE', { maximumFractionDigits: 1 })}%`
  return <section className="surface chart-card"><div className="section-head"><div><div className="eyebrow">MOVIMIENTO</div><h2>Asistencia</h2><p>Visitas registradas durante los últimos 7 días</p></div><span className="period-select">Últimos 7 días</span></div>
    <div className="chart-summary"><strong>{metrics.attendanceThisWeek.toLocaleString('es-PE')}</strong><span className={`trend-pill ${metrics.attendanceChangePercent < 0 ? 'trend-down' : ''}`}>{metrics.attendanceChangePercent < 0 ? <ArrowDownRight size={14} /> : <ArrowUpRight size={14} />} {changeLabel}</span><span>vs. 7 días anteriores</span></div>
    <div className="chart-body"><div className="chart-ylabels"><span>{maxCount.toLocaleString('es-PE')}</span><span>{Math.round(maxCount * .75).toLocaleString('es-PE')}</span><span>{Math.round(maxCount * .5).toLocaleString('es-PE')}</span><span>{Math.round(maxCount * .25).toLocaleString('es-PE')}</span><span>0</span></div><div className="bar-chart" role="img" aria-label={`Asistencia de los últimos siete días: ${metrics.attendanceThisWeek} visitas`}><div className="chart-grid"><i /><i /><i /><i /><i /></div><div className="bars-grid">{currentDays.map((day, index) => <div className="bar-group" key={day.date} title={`${day.count} visitas`}><div className="bar-stack"><span className="bar bar-muted" style={{ height: `${Math.max(0, previousDays[index].count / maxCount * 100)}%` }} /><span className="bar bar-lime" style={{ height: `${Math.max(0, day.count / maxCount * 100)}%` }} /></div><span className="bar-label">{day.label}</span></div>)}</div></div></div>
    <div className="chart-legend"><span><i className="legend-lime" /> Últimos 7 días</span><span><i className="legend-grey" /> 7 días previos</span><span className="peak-note">{metrics.attendancePreviousWeek.toLocaleString('es-PE')} visitas previas</span></div>
  </section>
}

function ClassesCard({ sessions, timeZone }: { sessions: ClassSchedule; timeZone: string }) {
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const todaysSessions = sessions.filter(session => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(session.startsAt) === todayKey).slice(0, 3)
  return <section className="surface classes-card"><div className="section-head"><div><div className="eyebrow">EN EL ESTUDIO</div><h2>Clases de hoy</h2><p>{new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(new Date())}</p></div><Link className="icon-button" aria-label="Ver calendario" href="/clases"><CalendarDays size={17} /></Link></div><div className="class-list">{todaysSessions.map(session => <div className="class-row" key={session.id}><span className="class-time">{new Intl.DateTimeFormat('es-PE', { hour: '2-digit', minute: '2-digit', timeZone }).format(session.startsAt)}</span><span className="class-avatar tint-lime">{session.coach.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span><span className="class-info"><strong>{session.name}</strong><small>con {session.coach}</small></span><span className="class-tag tint-lime">{session.category}</span><span className="class-capacity"><strong>{session.attendees.length}<i>/{session.capacity}</i></strong><small>lugares</small></span></div>)}{todaysSessions.length === 0 && <div className="directory-empty">No hay clases programadas para hoy.</div>}</div><Link className="view-schedule" href="/clases">Ver calendario completo <ArrowUpRight size={15} /></Link></section>
}

function RenewalCard({ metrics }: { metrics: DashboardMetrics }) {
  const rows = metrics.expiringMemberships
  return <section className="surface renewals-card"><div className="section-head"><div><div className="eyebrow">PARA TENER EN CUENTA</div><h2>Próximos vencimientos</h2></div><span className="renewals-count" aria-label={`${metrics.expiringCount} vencimientos en los próximos siete días`}>{metrics.expiringCount}</span></div><div className="renewal-list">{rows.map((member, index) => {
    const initials = member.memberName.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase()
    const daysUntilExpiry = Math.round((new Date(`${member.endsOn}T12:00:00Z`).getTime() - new Date(`${metrics.today}T12:00:00Z`).getTime()) / 86_400_000)
    const expiryLabel = daysUntilExpiry === 0 ? 'Vence hoy' : daysUntilExpiry === 1 ? 'Vence mañana' : `En ${daysUntilExpiry} días`
    const avatar = ['mint', 'yellow', 'blue', 'lilac', 'peach'][index % 5]
    return <div className="renewal-row" key={`${member.memberId ?? member.memberName}-${member.endsOn}`}><MemberAvatar member={{ initials, color: avatar }} size="small" /><span className="renewal-info"><strong>{member.memberName}</strong><small>{member.planName}</small></span><span className={`renewal-date ${daysUntilExpiry === 0 ? 'date-today' : ''}`}>{expiryLabel}</span><Link className="renewal-action" aria-label={`Revisar a ${member.memberName}`} href="/socios"><ArrowUpRight size={15} /></Link></div>
  })}{rows.length === 0 && <div className="directory-empty">No hay membresías por vencer en los próximos siete días.</div>}</div><Link className="view-renewals" href="/socios">Revisar membresías<ChevronRight size={15} /></Link></section>
}

type SummaryProps = {
  userName: string
  gymName: string
  currency: string
  metrics: DashboardMetrics
  permissions: Permission[]
  memberSummary: MemberSummary | null
  classSessions: ClassSchedule
  checkinMembers: CheckinMember[]
  checkinRecords: CheckinRecord[]
  checkinTimeZone: string
}

export default function DashboardSummary({
  userName,
  gymName,
  currency,
  metrics,
  permissions,
  memberSummary,
  classSessions,
  checkinMembers,
  checkinRecords,
  checkinTimeZone,
}: SummaryProps) {
  const [period, setPeriod] = useState('Este mes')
  const can = (permission: Permission) => permissions.includes(permission)
  const firstName = userName.trim().split(/\s+/)[0] || 'equipo'

  const revenueValue = period === 'Este mes' ? metrics.revenueThisMonth : metrics.revenuePreviousMonth
  const revenueBaseline = period === 'Este mes' ? metrics.revenuePreviousMonth : metrics.revenueTwoMonthsAgo
  const revenueChange = revenueBaseline === 0
    ? (revenueValue > 0 ? 100 : 0)
    : Math.round(((revenueValue - revenueBaseline) / revenueBaseline) * 1000) / 10
  const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: currency.trim(), maximumFractionDigits: 0 })

  type Kpi = { title: string; value: string; change: string; note: string; icon: LucideIcon; color: string; trend: boolean }
  const kpis: Kpi[] = ([
    can('finance.view') ? { title: period === 'Este mes' ? 'Ingresos del mes' : 'Ingresos del mes anterior', value: money.format(revenueValue), change: `${revenueChange > 0 ? '+' : ''}${revenueChange.toLocaleString('es-PE', { maximumFractionDigits: 1 })}%`, note: period === 'Este mes' ? 'vs. mes anterior' : 'vs. mes previo', icon: CreditCard, color: 'kpi-mint', trend: revenueChange >= 0 } : null,
    can('members.view') ? { title: 'Socios activos', value: metrics.activeMembers.toLocaleString('es-PE'), change: 'Vigentes', note: 'con membresía activa', icon: Users, color: 'kpi-blue', trend: true } : null,
    { title: 'Asistencia últimos 7 días', value: metrics.attendanceThisWeek.toLocaleString('es-PE'), change: `${metrics.attendanceChangePercent > 0 ? '+' : ''}${metrics.attendanceChangePercent.toLocaleString('es-PE', { maximumFractionDigits: 1 })}%`, note: 'vs. 7 días anteriores', icon: Activity, color: 'kpi-violet', trend: metrics.attendanceChangePercent >= 0 },
    can('memberships.view') ? { title: 'Por vencer', value: metrics.expiringCount.toLocaleString('es-PE'), change: metrics.expiringCount ? 'Requieren seguimiento' : 'Al día', note: 'en los próximos 7 días', icon: Clock3, color: 'kpi-orange', trend: false } : null,
  ] satisfies (Kpi | null)[]).filter((kpi): kpi is Kpi => kpi !== null)

  return <>
    <div className="welcome-row">
      <div><div className="eyebrow welcome-eyebrow"><span className="welcome-spark"><Sparkles size={13} /></span>{gymName}</div><h1>Todo en movimiento, <span>{firstName}.</span></h1><p>Así va tu gimnasio hoy. Acá tienes el resumen de un vistazo.</p></div>
      {can('members.manage') && <Link className="add-member-button" href="/socios"><Plus size={17} /> Nuevo socio</Link>}
    </div>
    <div className="kpi-grid">{kpis.map(({ title, value, change, note, icon: Icon, color, trend }) => <article className="surface kpi-card" key={title}><div className="kpi-top"><span>{title}</span><span className={`kpi-icon ${color}`}><Icon size={17} strokeWidth={1.8} /></span></div><div className="kpi-value">{value}</div><div className="kpi-bottom">{trend ? <span className="kpi-change"><ArrowUpRight size={13} />{change}</span> : <span className="kpi-urgent"><ArrowDownRight size={13} />{change}</span>}<span>{note}</span></div></article>)}</div>
    <div className="content-grid">
      <div className="dashboard-column">
        <AttendanceChart metrics={metrics} />
        {can('classes.view') && <div className="lower-grid"><ClassesCard sessions={classSessions} timeZone={metrics.timeZone} /></div>}
        {memberSummary && can('members.view') && <section className="surface members-card"><div className="section-head"><div><div className="eyebrow">TU COMUNIDAD</div><h2>Socios recientes</h2></div><Link className="filter-button" href="/socios"><SlidersHorizontal size={15} /> Gestionar</Link></div><div className="members-table"><div className="member-table-head"><span>SOCIO</span><span>MEMBRESÍA</span><span>ESTADO</span><span>VENCIMIENTO</span></div>{memberSummary.recent.map(member => <div className="member-table-row" key={member.id}><span className="member-name-cell" data-label="Socio"><MemberAvatar member={member} size="small" /><strong>{member.name}</strong></span><span className="member-plan" data-label="Membresía">{member.plan}</span><span data-label="Estado"><i className={`status-dot ${member.status === 'Activo' ? 'dot-active' : 'dot-expired'}`} />{member.status}</span><span className="member-date" data-label="Vencimiento">{member.expiresOn ? new Intl.DateTimeFormat('es', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${member.expiresOn}T12:00:00Z`)) : 'Sin membresía'}</span></div>)}</div><Link className="view-schedule member-list-link" href="/socios">Ver todos los socios <ArrowUpRight size={15} /></Link></section>}
      </div>
      <div className="right-column">
        {can('checkins.operate') && <LiveCheckinPanel compact initialMembers={checkinMembers} initialRecords={checkinRecords} timeZone={checkinTimeZone} />}
        {can('memberships.view') && <RenewalCard metrics={metrics} />}
      </div>
    </div>
    <footer className="dashboard-footer"><span><span className="footer-status" />Todos los sistemas operativos</span><span>Última sincronización hace 2 min</span><button type="button" onClick={() => setPeriod(period === 'Este mes' ? 'Mes anterior' : 'Este mes')}>Período: {period}<ChevronDown size={13} /></button>{can('members.manage') && <Link aria-label="Añadir socio" href="/socios" className="footer-add"><UserRoundPlus size={15} /></Link>}</footer>
  </>
}
