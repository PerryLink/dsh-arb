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

function parseCli(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    if (key === 'no-color') {
      out.color = true
      continue
    }
    if (key === 'color' || key === 'verbose') {
      out[key] = true
      continue
    }
    const camel = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    out[camel] = argv[++i]
  }
  return out
}

/** Resolve config: defaults < file < env (ARB_*) < argv; see README.md. */
export function resolveConfig({ defaults = {}, file = {}, env = {}, argv = [] } = {}) {
  const fromEnv = {}
  for (const [k, v] of Object.entries(env)) {
    if (!k.startsWith('ARB_')) continue
    fromEnv[k.slice(4).toLowerCase().replace(/_/g, '')] = v
  }
  return { ...DEFAULTS, ...defaults, ...fromEnv, ...file, ...parseCli(argv) }
}
