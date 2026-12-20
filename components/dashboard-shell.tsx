'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import CommandPalette, { type PaletteItem } from '@/components/command-palette'
import NotificationCenter from '@/components/notification-center'
import { authClient } from '@/lib/auth-client'
import type { BillingGate } from '@/lib/billing'
import type { CommunicationData, CommunicationSegment } from '@/lib/notifications'
import { roleLabel, type GymRole, type Permission } from '@/lib/permissions'
import {
  Activity, Boxes, CalendarDays, Check, ChevronDown, ChevronRight, CircleAlert, CircleHelp,
  CreditCard, Download, Ellipsis, LayoutDashboard, LogOut, Menu, MessageCircle, Search,
  Settings2, Sparkles, UserRound, Users, type LucideIcon,
} from 'lucide-react'

type NavItem = {
  label: string
  href: string
  icon: LucideIcon
  permission: Permission
  hint?: string
  adminOnly?: boolean
}

const MAIN_NAV: NavItem[] = [
  { label: 'Resumen', href: '/resumen', icon: LayoutDashboard, permission: 'dashboard.view' },
  { label: 'Socios', href: '/socios', icon: Users, permission: 'members.view' },
  { label: 'Clases', href: '/clases', icon: CalendarDays, permission: 'classes.view' },
  { label: 'Planes', href: '/planes', icon: CreditCard, permission: 'memberships.view' },
  { label: 'Finanzas', href: '/finanzas', icon: CreditCard, permission: 'finance.view' },
  { label: 'Inventario', href: '/inventario', icon: Boxes, permission: 'products.view' },
  { label: 'Comunicaciones', href: '/comunicaciones', icon: MessageCircle, permission: 'communications.view' },
]

const QUICK_NAV: NavItem[] = [
  { label: 'Check-in', href: '/check-in', icon: Check, permission: 'checkins.operate', hint: 'Recepción y pases QR' },
  { label: 'Equipo', href: '/equipo', icon: UserRound, permission: 'team.manage', hint: 'Personas y permisos' },
  { label: 'Configuración', href: '/configuracion', icon: Settings2, permission: 'settings.manage', hint: 'Datos del gimnasio' },
  { label: 'Suscripción', href: '/suscripcion', icon: Sparkles, permission: 'dashboard.view', hint: 'Plan y facturación', adminOnly: true },
]

type ShellProps = {
  userName: string
  role: GymRole
  permissions: Permission[]
  gym: { name: string; slug: string }
  memberCount: number
  attendanceToday: number
  communicationData: CommunicationData
  billingAlert: BillingGate | null
  children: ReactNode
}

export default function DashboardShell({
  userName,
  role,
  permissions,
  gym,
  memberCount,
  attendanceToday,
  communicationData,
  billingAlert,
  children,
}: ShellProps) {
  const router = useRouter()
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)

  const permissionSet = useMemo(() => new Set(permissions), [permissions])
  const canSee = (item: NavItem) => permissionSet.has(item.permission) && (!item.adminOnly || role === 'gym_admin')
  const mainItems = useMemo(() => MAIN_NAV.filter(canSee), [permissionSet, role])
  const quickItems = useMemo(() => QUICK_NAV.filter(canSee), [permissionSet, role])
  const allItems = useMemo(() => [...mainItems, ...quickItems], [mainItems, quickItems])
  const activeLabel = allItems.find(item => item.href === pathname)?.label ?? 'Resumen'
  const firstName = userName.trim().split(/\s+/)[0] || 'equipo'
  const today = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())

  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(open => !open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  async function handleSignOut() {
    await authClient.signOut()
    router.replace('/sign-in')
    router.refresh()
  }

  function openSegment(segment: CommunicationSegment) {
    router.push(`/comunicaciones?segment=${encodeURIComponent(segment)}`)
  }

  const paletteItems = useMemo<PaletteItem[]>(() => [
    ...mainItems.map(item => ({
      id: item.label,
      label: item.label,
      hint: 'Ir a la sección',
      icon: item.icon,
      run: () => router.push(item.href),
    })),
    ...quickItems.map(item => ({
      id: item.label,
      label: item.label,
      hint: item.hint ?? 'Acceso rápido',
      icon: item.icon,
      run: () => router.push(item.href),
    })),
    {
      id: 'Cerrar sesión',
      label: 'Cerrar sesión',
      hint: 'Salir de tu cuenta',
      icon: LogOut,
      run: handleSignOut,
    },
  ], [mainItems, quickItems, router])

  return (
    <main className="dashboard-shell">
      {mobileOpen && <button className="mobile-scrim" aria-label="Cerrar menú" onClick={() => setMobileOpen(false)} />}
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
        <Link className="brand" href="/resumen" aria-label="Pulso inicio"><span className="brand-mark"><Activity size={19} strokeWidth={2.6} /></span><span>pulso<span className="brand-period">.</span></span></Link>
        <button className="gym-switcher"><span className="gym-monogram">{gym.name.trim().slice(0, 1).toUpperCase()}</span><span className="gym-copy"><strong>{gym.name}</strong><small>{gym.slug}</small></span><ChevronDown size={15} /></button>
        <div className="nav-caption">ESPACIO DE TRABAJO</div>
        <nav aria-label="Navegación principal" className="main-nav">
          {mainItems.map(({ label, href, icon: Icon }) => (
            <Link key={href} href={href} className={`nav-link ${pathname === href ? 'nav-active' : ''}`} aria-current={pathname === href ? 'page' : undefined} onClick={() => setMobileOpen(false)}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>{label === 'Socios' && permissionSet.has('members.view') && <span className="nav-count">{memberCount.toLocaleString('es-PE')}</span>}
            </Link>
          ))}
        </nav>
        {quickItems.length > 0 && <>
          <div className="nav-caption tools-caption">ACCESOS RÁPIDOS</div>
          {quickItems.map(({ label, href, icon: Icon }) => (
            <Link key={href} href={href} className={`nav-link ${pathname === href ? 'nav-active' : ''}`} aria-current={pathname === href ? 'page' : undefined} onClick={() => setMobileOpen(false)}>
              <Icon size={17} /><span>{label}</span>{label === 'Suscripción' && <Sparkles size={13} className="nav-spark" />}
            </Link>
          ))}
        </>}
        <div className="sidebar-bottom">
          <div className="capacity-card"><div className="capacity-head"><span>Visitas de hoy</span><span>{attendanceToday.toLocaleString('es-PE')}</span></div><p>{attendanceToday === 1 ? 'check-in registrado' : 'check-ins registrados'}</p></div>
          <div className="profile-row"><span className="profile-avatar">{userName.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span><span className="profile-name"><strong>{userName}</strong><small>{roleLabel(role)}</small></span><Ellipsis size={18} /><button className="sidebar-signout" onClick={handleSignOut} aria-label="Cerrar sesión" title="Cerrar sesión"><LogOut size={15} /></button></div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Abrir menú" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{activeLabel}</strong></div>
          <div className="topbar-right">
            <button className="topbar-search" onClick={() => setPaletteOpen(true)} aria-label="Buscar secciones y acciones"><Search size={15} /><span>Buscar</span><kbd>⌘K</kbd></button>
            <span className="topbar-date">{today}</span>
            <button className="icon-button top-help" aria-label="Ayuda y atajos" title="Buscar secciones (⌘K)" onClick={() => setPaletteOpen(true)}><CircleHelp size={18} /></button>
            <NotificationCenter data={communicationData} onOpenSegment={openSegment} />
            <span className="topbar-divider" />
            <button className="topbar-profile" aria-label={`Cerrar sesión de ${userName}`} title="Cerrar sesión" onClick={handleSignOut}><span className="profile-avatar top-avatar">{userName.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span><span className="topbar-user-name">{userName}</span><LogOut size={14} /></button>
          </div>
        </header>
        {billingAlert && (
          <div className={`billing-alert billing-alert-${billingAlert.level}`} role="status">
            <CircleAlert size={16} />
            <div className="billing-alert-copy">
              <strong>{billingAlert.title}</strong>
              <span>{billingAlert.message}</span>
            </div>
            <div className="billing-alert-actions">
              {role === 'gym_admin' && <Link href="/suscripcion" className="billing-alert-action">{billingAlert.level === 'restricted' ? 'Reactivar suscripción' : 'Ver suscripción'}</Link>}
              {role === 'gym_admin' && billingAlert.level === 'restricted' && <a href="/api/billing/export?type=socios" className="billing-alert-export"><Download size={12} /> Exportar socios</a>}
            </div>
          </div>
        )}
        <div className="dashboard-content">
          {children || (
            <div className="welcome-row">
              <div><div className="eyebrow">PULSO</div><h1>Hola de nuevo, <span>{firstName}.</span></h1><p>Tu espacio de trabajo está listo.</p></div>
            </div>
          )}
        </div>
      </div>

      <CommandPalette open={paletteOpen} items={paletteItems} onClose={() => setPaletteOpen(false)} />
    </main>
  )
}
