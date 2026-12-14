export const name = 'json-pick'
export const inject = []

const INVALID_ARGS = 'INVALID_ARGS'
const FILE_NOT_FOUND = 'FILE_NOT_FOUND'
const INVALID_JSON = 'INVALID_JSON'
const PATH_NOT_FOUND = 'PATH_NOT_FOUND'

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

export function apply(ctx, config) {
  ctx.tools.register({
    name: 'json_pick',
    description: 'Pick a nested value from a JSON file by a path array.',
    parameters: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Workspace-relative JSON file path.' },
        path: { type: 'array', description: 'Sequence of object keys / array indices.' },
      },
      required: ['file_path', 'path'],
      additionalProperties: false,
    },
    async execute(args) {
      if (!args || typeof args.file_path !== 'string' || args.file_path.trim() === '') {
        throw codedError(INVALID_ARGS, 'file_path must be a non-empty string')
      }
      if (!Array.isArray(args.path) || args.path.length === 0 || args.path.some(k => typeof k !== 'string' && typeof k !== 'number')) {
        throw codedError(INVALID_ARGS, 'path must be a non-empty array of strings/numbers')
      }
      let raw
      try {
        raw = ctx.fs.readFile(args.file_path)
      } catch (error) {
        if (error && error.code === 'ENOENT') throw codedError(FILE_NOT_FOUND, 'file not found: ' + args.file_path)
        throw error
      }
      let data
      try {
        data = JSON.parse(raw)
      } catch (error) {
        throw codedError(INVALID_JSON, 'invalid JSON in ' + args.file_path)
      }
      let current = data
      for (const key of args.path) {
        const isIndex = typeof key === 'number'
        if (isIndex) {
          if (!Array.isArray(current) || !Number.isInteger(key) || key < 0 || key >= current.length) {
            throw codedError(PATH_NOT_FOUND, 'path not found')
          }
        } else if (current === null || typeof current !== 'object' || Array.isArray(current) || !Object.prototype.hasOwnProperty.call(current, key)) {
          throw codedError(PATH_NOT_FOUND, 'path not found')
        }
        current = current[key]
      }
      return { found: true, value: current }
    },
  })
}
