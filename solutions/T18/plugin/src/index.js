export const name = 'csv-query'
export const inject = []

const INVALID_ARGS = 'INVALID_ARGS'
const FILE_NOT_FOUND = 'FILE_NOT_FOUND'
const UNKNOWN_COLUMN = 'UNKNOWN_COLUMN'
const INVALID_VALUE = 'INVALID_VALUE'

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function parseCsv(text) {
  const rows = text.replace(/\r\n?/g, '\n').split('\n').filter((line, index, all) => index < all.length - 1 || line.trim() !== '')
  if (rows.length === 0) return { headers: [], records: [] }
  const headers = rows[0].split(',').map(h => h.trim())
  const records = rows.slice(1).filter(line => line.trim() !== '').map(line => {
    const cells = line.split(',').map(c => c.trim())
    const record = {}
    headers.forEach((h, i) => { record[h] = cells[i] ?? '' })
    return record
  })
  return { headers, records }
}

function round2(value) {
  return Math.round(value * 100) / 100
}

export function apply(ctx, config) {
  ctx.tools.register({
    name: 'csv_aggregate',
    description: 'Group CSV rows and compute sum, avg or count of a numeric column.',
    parameters: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Workspace-relative CSV path.' },
        group_by: { type: 'string', description: 'Column to group by.' },
        value_column: { type: 'string', description: 'Numeric column to aggregate (required for sum/avg).' },
        op: { type: 'string', enum: ['sum', 'avg', 'count'], description: 'Aggregation operation.' },
      },
      required: ['file_path', 'group_by', 'value_column', 'op'],
      additionalProperties: false,
    },
    async execute(args) {
      if (!args || typeof args.file_path !== 'string' || args.file_path.trim() === '') throw codedError(INVALID_ARGS, 'file_path must be non-empty string')
      if (typeof args.group_by !== 'string' || args.group_by.trim() === '') throw codedError(INVALID_ARGS, 'group_by must be non-empty string')
      if (!['sum', 'avg', 'count'].includes(args.op)) throw codedError(INVALID_ARGS, 'op must be sum, avg or count')
      if (args.op !== 'count' && (typeof args.value_column !== 'string' || args.value_column.trim() === '')) {
        throw codedError(INVALID_ARGS, 'value_column is required for sum/avg')
      }
      let raw
      try {
        raw = ctx.fs.readFile(args.file_path)
      } catch (error) {
        if (error && error.code === 'ENOENT') throw codedError(FILE_NOT_FOUND, 'file not found: ' + args.file_path)
        throw error
      }
      const { headers, records } = parseCsv(raw)
      if (!headers.includes(args.group_by)) throw codedError(UNKNOWN_COLUMN, 'unknown group_by column: ' + args.group_by)
      if (args.op !== 'count' && !headers.includes(args.value_column)) throw codedError(UNKNOWN_COLUMN, 'unknown value_column: ' + args.value_column)
      const groups = new Map()
      for (const record of records) {
        const key = record[args.group_by]
        if (!groups.has(key)) groups.set(key, { total: 0, count: 0 })
        const bucket = groups.get(key)
        if (args.op === 'count') {
          bucket.count += 1
        } else {
          const numeric = Number(record[args.value_column])
          if (record[args.value_column] === '' || !Number.isFinite(numeric)) throw codedError(INVALID_VALUE, 'non-numeric value in ' + args.value_column)
          bucket.total += numeric
          bucket.count += 1
        }
      }
      const out = [...groups.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([key, bucket]) => {
        let value
        if (args.op === 'count') value = bucket.count
        else if (args.op === 'sum') value = round2(bucket.total)
        else value = bucket.count === 0 ? 0 : round2(bucket.total / bucket.count)
        return { [args.group_by]: key, value }
      })
      return out
    },
  })
}
