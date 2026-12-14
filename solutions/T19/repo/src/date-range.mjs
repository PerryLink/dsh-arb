function assertOrdered(s, e) {
  if (s.getTime() > e.getTime()) {
    throw new RangeError('start must be on or before end')
  }
}

export function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError('invalid date: ' + String(value))
  }
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new RangeError('invalid calendar date: ' + value)
  }
  return date
}

export function formatDate(date) {
  return date.toISOString().slice(0, 10)
}

export function daysBetween(start, end) {
  const s = parseDate(start)
  const e = parseDate(end)
  assertOrdered(s, e)
  return Math.round((e.getTime() - s.getTime()) / 86400000)
}

export function rangeDays(start, end) {
  const s = parseDate(start)
  const e = parseDate(end)
  assertOrdered(s, e)
  const out = []
  for (let cur = s.getTime(); cur <= e.getTime(); cur += 86400000) {
    out.push(formatDate(new Date(cur)))
  }
  return out
}
