export class ConfigError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ConfigError'
    this.code = 'CONFIG_ERROR'
  }
}

const DEFAULTS = {
  host: 'localhost',
  port: 3000,
  logLevel: 'info',
  maxRetries: 2,
  color: true,
  verbose: false,
}

const LOG_LEVELS = ['debug', 'info', 'warn', 'error']
const VALUE_FLAGS = {
  host: 'host',
  port: 'port',
  'log-level': 'logLevel',
  'max-retries': 'maxRetries',
}
const BOOL_FLAGS = { color: 'color', verbose: 'verbose' }

function parseBoolean(raw, source) {
  if (typeof raw === 'boolean') return raw
  const s = String(raw).trim().toLowerCase()
  if (['true', '1', 'yes', 'on'].includes(s)) return true
  if (['false', '0', 'no', 'off'].includes(s)) return false
  throw new ConfigError(`${source}: expected a boolean, got ${JSON.stringify(raw)}`)
}

function parseInteger(raw, source) {
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw
  const s = String(raw).trim()
  if (!/^-?\d+$/.test(s)) throw new ConfigError(`${source}: expected an integer, got ${JSON.stringify(raw)}`)
  return Number(s)
}

function envToKey(name) {
  if (!name.startsWith('ARB_')) return undefined
  const rest = name.slice(4).toLowerCase()
  if (rest === 'log_level') return 'logLevel'
  if (rest === 'max_retries') return 'maxRetries'
  if (rest === 'host' || rest === 'port' || rest === 'color' || rest === 'verbose') return rest
  return undefined
}

function parseCli(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') break
    if (!arg.startsWith('--')) throw new ConfigError(`unexpected argument: ${arg}`)
    let name = arg.slice(2)
    let inlineValue
    const eq = name.indexOf('=')
    if (eq >= 0) {
      inlineValue = name.slice(eq + 1)
      name = name.slice(0, eq)
    }
    if (name.startsWith('no-')) {
      const positive = name.slice(3)
      if (!(positive in BOOL_FLAGS)) throw new ConfigError(`unknown flag: --${name}`)
      if (inlineValue !== undefined) throw new ConfigError(`--${name} does not take a value`)
      out[BOOL_FLAGS[positive]] = false
      continue
    }
    if (name in BOOL_FLAGS) {
      if (inlineValue !== undefined) {
        out[BOOL_FLAGS[name]] = parseBoolean(inlineValue, `--${name}`)
      } else {
        out[BOOL_FLAGS[name]] = true
      }
      continue
    }
    if (name in VALUE_FLAGS) {
      const value = inlineValue !== undefined ? inlineValue : argv[++i]
      if (value === undefined) throw new ConfigError(`missing value for --${name}`)
      out[VALUE_FLAGS[name]] = value
      continue
    }
    throw new ConfigError(`unknown flag: --${name}`)
  }
  return out
}

/** Resolve config: defaults < file < env (ARB_*) < argv; see README.md. */
export function resolveConfig({ defaults = {}, file = {}, env = {}, argv = [] } = {}) {
  const raw = { ...DEFAULTS, ...defaults, ...file }
  for (const [k, v] of Object.entries(env)) {
    const key = envToKey(k)
    if (key !== undefined) raw[key] = v
  }
  Object.assign(raw, parseCli(argv))
  const config = {
    host: String(raw.host ?? '').trim(),
    port: parseInteger(raw.port, 'port'),
    logLevel: String(raw.logLevel).trim().toLowerCase(),
    maxRetries: parseInteger(raw.maxRetries, 'maxRetries'),
    color: parseBoolean(raw.color, 'color'),
    verbose: parseBoolean(raw.verbose, 'verbose'),
  }
  if (config.host === '') throw new ConfigError('host must not be empty')
  if (config.port < 1 || config.port > 65535) throw new ConfigError(`port out of range: ${config.port}`)
  if (config.maxRetries < 0 || config.maxRetries > 10) throw new ConfigError(`maxRetries out of range: ${config.maxRetries}`)
  if (!LOG_LEVELS.includes(config.logLevel)) throw new ConfigError(`invalid logLevel: ${config.logLevel}`)
  return config
}
