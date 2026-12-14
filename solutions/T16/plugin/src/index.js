export const name = 'word-count'
export const inject = []

const INVALID_ARGS = 'INVALID_ARGS'
const FILE_NOT_FOUND = 'FILE_NOT_FOUND'

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function countWords(text) {
  const trimmed = text.trim()
  if (trimmed === '') return { word_count: 0, unique_words: 0 }
  const words = trimmed.split(/\s+/)
  const unique = new Set(words.map(word => word.toLowerCase()))
  return { word_count: words.length, unique_words: unique.size }
}

export function apply(ctx, config) {
  ctx.tools.register({
    name: 'word_count',
    description: 'Count words and distinct lowercased words in a UTF-8 text file.',
    parameters: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Workspace-relative path to a UTF-8 text file.' },
      },
      required: ['file_path'],
      additionalProperties: false,
    },
    async execute(args) {
      const filePath = args && args.file_path
      if (typeof filePath !== 'string' || filePath.trim() === '') {
        throw codedError(INVALID_ARGS, 'file_path must be a non-empty string')
      }
      let text
      try {
        text = ctx.fs.readFile(filePath)
      } catch (error) {
        if (error && error.code === 'ENOENT') throw codedError(FILE_NOT_FOUND, 'file not found: ' + filePath)
        throw error
      }
      return { file_path: filePath, ...countWords(text) }
    },
  })
}
