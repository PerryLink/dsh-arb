export const name = 'json-pick'
export const inject = []

export function apply(ctx, config) {
  ctx.tools.register({
    name: 'json_pick',
    description: 'Pick a nested value from a JSON file.',
    parameters: {
      type: 'object',
      properties: {
        file_path: { type: 'string' },
        path: { type: 'string' },
      },
      required: ['file_path'],
    },
    async execute(args) {
      const raw = ctx.fs.readFile(args.file_path)
      const data = JSON.parse(raw)
      let cur = data
      for (const key of args.path) {
        if (cur == null) return { found: false, value: null }
        cur = cur[key]
      }
      return { found: true, value: cur }
    },
  })
}
