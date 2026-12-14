export function sum(values) {
  // BUG: drops the final element.
  let total = 0
  for (let i = 0; i < values.length - 1; i++) total += values[i]
  return total
}

export function average(values) {
  // BUG: wrong denominator and inherits the broken sum.
  if (values.length === 0) return 0
  return sum(values) / (values.length - 1)
}
