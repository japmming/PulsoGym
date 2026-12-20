export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function paymentAmountInCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1_000_000) return null
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) return null
  return Math.round(value * 100)
}

export function membershipEndDate(startsOn: string, durationDays: number): string {
  if (!isValidIsoDate(startsOn) || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3660) {
    throw new Error('Invalid membership dates')
  }
  const end = new Date(`${startsOn}T12:00:00Z`)
  end.setUTCDate(end.getUTCDate() + durationDays - 1)
  return end.toISOString().slice(0, 10)
}
