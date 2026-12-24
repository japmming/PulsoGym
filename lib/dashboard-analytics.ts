export function dateInTimezone(date: Date, timeZone: string) {
  const safeZone = (() => {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(date)
      return timeZone
    } catch {
      return 'America/Lima'
    }
  })()
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: safeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

export function monthInTimezone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date)
  return `${parts.find(part => part.type === 'year')?.value}-${parts.find(part => part.type === 'month')?.value}`
}

export function offsetIsoDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

/** Convierte fecha y hora local de una zona IANA a un instante UTC. */
export function zonedLocalToUtc(date: string, time: string, timeZone: string): Date {
  const safeZone = (() => {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
      return timeZone
    } catch {
      return 'America/Lima'
    }
  })()
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  })
  // Se parte de una estimación UTC y se corrige con el offset real de la zona.
  const utcGuess = new Date(`${date}T${time}:00Z`)
  let result = utcGuess
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const formatted = parts.formatToParts(result)
    const pick = (type: string) => Number(formatted.find(part => part.type === type)?.value ?? 0)
    const localAsUtc = Date.UTC(
      pick('year'), pick('month') - 1, pick('day'),
      pick('hour'), pick('minute'), pick('second'),
    )
    const diff = localAsUtc - utcGuess.getTime()
    if (diff === 0) break
    result = new Date(result.getTime() - diff)
  }
  return result
}

export function percentageChange(current: number, previous: number) {
  if (previous === 0) return current > 0 ? 100 : 0
  return Math.round(((current - previous) / previous) * 1000) / 10
}
