'use server'

import { and, eq, gte, isNull, lte, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { checkinRecords, gymMembers, gymProfiles, memberMemberships, membershipPlans, paymentAllocations, payments, productSales } from '@/lib/db/schema'
import { requireGymContext } from '@/lib/gym-context'
import { hasPermission } from '@/lib/permissions'
import { dateInTimezone, monthInTimezone, offsetIsoDate, percentageChange } from '@/lib/dashboard-analytics'

export async function getDashboardMetrics() {
  const access = await requireGymContext('dashboard.view')
  const { gymId } = access
  const canViewFinance = hasPermission(access.permissions, 'finance.view')
  const canViewMembers = hasPermission(access.permissions, 'members.view')
  const canViewMemberships = hasPermission(access.permissions, 'memberships.view')
  const [profile] = await db.select({ timezone: gymProfiles.timezone }).from(gymProfiles)
    .where(eq(gymProfiles.id, gymId)).limit(1)
  const timeZone = profile?.timezone ?? 'America/Lima'
  const today = dateInTimezone(new Date(), timeZone)
  const firstDayOfMonth = `${today.slice(0, 7)}-01`
  const previousMonthDate = offsetIsoDate(firstDayOfMonth, -1)
  const previousMonth = previousMonthDate.slice(0, 7)
  const twoMonthsAgo = offsetIsoDate(`${previousMonth}-01`, -1).slice(0, 7)
  const month = today.slice(0, 7)
  const twoWeeksAgo = offsetIsoDate(today, -13)
  const sevenDaysAhead = offsetIsoDate(today, 7)
  const now = new Date()
  const threeMonthsAgo = new Date(now)
  threeMonthsAgo.setUTCDate(threeMonthsAgo.getUTCDate() - 100)

  const [activeAssignments, expiring, expiringCountRows, attendanceRows, monthlyPayments, monthlySales, unpaidRows] = await Promise.all([
    db.select({ memberId: memberMemberships.memberId })
      .from(memberMemberships)
      .leftJoin(gymMembers, and(eq(gymMembers.id, memberMemberships.memberId), eq(gymMembers.gymId, gymId)))
      .where(and(
        eq(memberMemberships.gymId, gymId),
        eq(memberMemberships.status, 'active'),
        lte(memberMemberships.startsOn, today),
        gte(memberMemberships.endsOn, today),
        sql`(${gymMembers.id} is null or ${gymMembers.status} = 'active')`,
      )),
    db.select({
      memberId: memberMemberships.memberId,
      memberName: memberMemberships.memberName,
      planName: membershipPlans.name,
      endsOn: memberMemberships.endsOn,
    }).from(memberMemberships)
      .innerJoin(membershipPlans, and(eq(membershipPlans.id, memberMemberships.planId), eq(membershipPlans.gymId, gymId)))
      .leftJoin(gymMembers, and(eq(gymMembers.id, memberMemberships.memberId), eq(gymMembers.gymId, gymId)))
      .where(and(
        eq(memberMemberships.gymId, gymId),
        eq(memberMemberships.status, 'active'),
        lte(memberMemberships.startsOn, today),
        gte(memberMemberships.endsOn, today),
        lte(memberMemberships.endsOn, sevenDaysAhead),
        sql`(${gymMembers.id} is null or ${gymMembers.status} = 'active')`,
      ))
      .orderBy(memberMemberships.endsOn)
      .limit(100),
    db.select({ count: sql<number>`count(*)::int` })
      .from(memberMemberships)
      .leftJoin(gymMembers, and(eq(gymMembers.id, memberMemberships.memberId), eq(gymMembers.gymId, gymId)))
      .where(and(
        eq(memberMemberships.gymId, gymId),
        eq(memberMemberships.status, 'active'),
        lte(memberMemberships.startsOn, today),
        gte(memberMemberships.endsOn, today),
        lte(memberMemberships.endsOn, sevenDaysAhead),
        sql`(${gymMembers.id} is null or ${gymMembers.status} = 'active')`,
      )),
    db.select({
      localDate: checkinRecords.localDate,
      count: sql<number>`count(*)::int`,
    }).from(checkinRecords)
      .where(and(eq(checkinRecords.gymId, gymId), gte(checkinRecords.localDate, twoWeeksAgo), lte(checkinRecords.localDate, today)))
      .groupBy(checkinRecords.localDate),
    db.select({ createdAt: paymentAllocations.createdAt, amount: paymentAllocations.amount })
      .from(paymentAllocations)
      .innerJoin(payments, and(eq(payments.id, paymentAllocations.paymentId), eq(payments.gymId, gymId)))
      .where(and(
        eq(paymentAllocations.gymId, gymId),
        gte(paymentAllocations.createdAt, threeMonthsAgo),
        ne(payments.status, 'voided'),
      )),
    // Las ventas de tienda también son ingreso del gimnasio.
    db.select({ createdAt: productSales.createdAt, total: productSales.total })
      .from(productSales)
      .where(and(
        eq(productSales.gymId, gymId),
        gte(productSales.createdAt, threeMonthsAgo),
        isNull(productSales.voidedAt),
      )),
    db.select({ amount: payments.amount, amountPaid: payments.amountPaid })
      .from(payments)
      .where(and(eq(payments.gymId, gymId), sql`${payments.status} in ('pending', 'overdue')`)),
  ])

  const attendanceByDate = new Map(attendanceRows.map(row => [row.localDate, row.count]))
  const attendance = Array.from({ length: 14 }, (_, index) => {
    const date = offsetIsoDate(twoWeeksAgo, index)
    return {
      date,
      label: new Intl.DateTimeFormat('es', { timeZone, weekday: 'short' }).format(new Date(`${date}T12:00:00Z`)).replace('.', '').toUpperCase(),
      count: attendanceByDate.get(date) ?? 0,
    }
  })
  const currentAttendance = attendance.slice(7).reduce((total, day) => total + day.count, 0)
  const previousAttendance = attendance.slice(0, 7).reduce((total, day) => total + day.count, 0)
  const change = percentageChange(currentAttendance, previousAttendance)
  const revenueByMonth = new Map<string, number>()
  for (const allocation of monthlyPayments) {
    const key = monthInTimezone(allocation.createdAt, timeZone)
    revenueByMonth.set(key, (revenueByMonth.get(key) ?? 0) + Number(allocation.amount))
  }
  for (const sale of monthlySales) {
    const key = monthInTimezone(sale.createdAt, timeZone)
    revenueByMonth.set(key, (revenueByMonth.get(key) ?? 0) + Number(sale.total))
  }
  const activeMemberIds = new Set(activeAssignments.map(row => row.memberId).filter((id): id is string => Boolean(id)))
  const unpaidTotal = unpaidRows.reduce((total, payment) => total + Math.max(0, Number(payment.amount) - Number(payment.amountPaid)), 0)

  return {
    today,
    timeZone,
    activeMembers: canViewMembers ? activeMemberIds.size : 0,
    revenueThisMonth: canViewFinance ? Math.round((revenueByMonth.get(month) ?? 0) * 100) / 100 : 0,
    revenuePreviousMonth: canViewFinance ? Math.round((revenueByMonth.get(previousMonth) ?? 0) * 100) / 100 : 0,
    revenueTwoMonthsAgo: canViewFinance ? Math.round((revenueByMonth.get(twoMonthsAgo) ?? 0) * 100) / 100 : 0,
    attendance,
    attendanceThisWeek: currentAttendance,
    attendancePreviousWeek: previousAttendance,
    attendanceChangePercent: change,
    expiringMemberships: canViewMemberships ? expiring.map(row => ({ ...row, memberId: row.memberId ?? null })) : [],
    expiringCount: canViewMemberships ? Number(expiringCountRows[0]?.count ?? 0) : 0,
    unpaidCount: canViewFinance ? unpaidRows.length : 0,
    unpaidTotal: canViewFinance ? Math.round(unpaidTotal * 100) / 100 : 0,
  }
}
