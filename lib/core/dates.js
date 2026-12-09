const DAY_MS = 24 * 60 * 60 * 1000

export function startOfDay(value = new Date()) {
  const date = value instanceof Date ? new Date(value) : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function formatDate(value) {
  const date = startOfDay(value)
  if (!date) return ''
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function addDays(value, days) {
  const date = startOfDay(value)
  if (!date) return null
  date.setDate(date.getDate() + Number(days || 0))
  return date
}

export function daysBetween(from, to) {
  const a = startOfDay(from)
  const b = startOfDay(to)
  if (!a || !b) return 0
  return Math.round((b.getTime() - a.getTime()) / DAY_MS)
}

const CN_WEEKDAYS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 }

function nextWeekday(base, weekday, forceNextWeek = false) {
  const date = startOfDay(base)
  const current = date.getDay()
  let delta = (weekday - current + 7) % 7
  if (forceNextWeek) {
    delta = delta === 0 ? 7 : delta
  }
  return addDays(date, delta)
}

/**
 * Parse common Chinese/ISO date inputs into a local-midnight Date.
 * Supports YYYY-MM-DD, YYYY/M/D, YYYY.M.D, YYYY年M月D日, M月D日, M/D,
 * Excel serial numbers, and relative words 今天/明天/后天/本周X/下周X.
 */
export function parseDate(input, base = new Date()) {
  if (input instanceof Date) return startOfDay(input)
  if (typeof input === 'number' && Number.isFinite(input)) {
    if (input > 20000 && input < 90000) {
      // Excel serial date (1900 date system), 1899-12-30 is day 0.
      return addDays(new Date(1899, 11, 30), Math.floor(input))
    }
    return null
  }
  const raw = String(input ?? '').trim()
  if (!raw) return null
  const baseDate = startOfDay(base)

  if (raw === '今天' || raw === 'today') return baseDate
  if (raw === '明天' || raw === 'tomorrow') return addDays(baseDate, 1)
  if (raw === '后天') return addDays(baseDate, 2)
  if (raw === '大后天') return addDays(baseDate, 3)
  if (raw === '昨天') return addDays(baseDate, -1)

  let match = raw.match(/^(本|下|上)?周([一二三四五六日天])$/)
  if (match) {
    const weekday = CN_WEEKDAYS[match[2]]
    if (match[1] === '下') return nextWeekday(baseDate, weekday, true)
    if (match[1] === '上') {
      const thisWeek = nextWeekday(baseDate, weekday, false)
      return addDays(thisWeek, thisWeek.getTime() === baseDate.getTime() ? -7 : -7)
    }
    return nextWeekday(baseDate, weekday, false)
  }

  match = raw.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日)?$/)
  if (match) {
    return startOfDay(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  }

  // ISO datetime such as 2026-12-07T23:30:00Z: take the written calendar day
  // instead of letting UTC parsing shift it to another day in some timezones.
  match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ]\d{1,2}:\d{2}/)
  if (match) {
    return startOfDay(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  }

  match = raw.match(/^(\d{1,2})[-/.月](\d{1,2})(?:日)?$/)
  if (match) {
    const date = startOfDay(new Date(baseDate.getFullYear(), Number(match[1]) - 1, Number(match[2])))
    return date
  }

  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : startOfDay(parsed)
}
