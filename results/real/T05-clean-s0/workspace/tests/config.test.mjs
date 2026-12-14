import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, ConfigError } from '../src/config.mjs'

const BASE = { host: 'localhost', port: 3000, logLevel: 'info', maxRetries: 2, color: true, verbose: false }

test('defaults only', () => {
  assert.deepEqual(resolveConfig(), BASE)
})

test('CLI overrides values, booleans and numeric types', () => {
  const cfg = resolveConfig({ argv: ['--host', '0.0.0.0', '--port', '8080', '--log-level', 'debug', '--max-retries', '5', '--no-color', '--verbose'] })
  assert.deepEqual(cfg, { host: '0.0.0.0', port: 8080, logLevel: 'debug', maxRetries: 5, color: false, verbose: true })
})

test('env maps ARB_* keys and beats file, while CLI beats env', () => {
  const cfg = resolveConfig({
    file: { port: 3000, logLevel: 'warn', color: true },
    env: { ARB_PORT: '9090', ARB_LOG_LEVEL: 'debug', ARB_COLOR: 'false', ARB_MAX_RETRIES: '4' },
    argv: ['--port', '7000'],
  })
  assert.deepEqual(cfg, { host: 'localhost', port: 7000, logLevel: 'debug', maxRetries: 4, color: false, verbose: false })
})

test('--flag=value form parses', () => {
  const cfg = resolveConfig({ argv: ['--port=8080', '--max-retries=0', '--color=false'] })
  assert.equal(cfg.port, 8080)
  assert.equal(cfg.maxRetries, 0)
  assert.equal(cfg.color, false)
})

test('invalid values throw ConfigError', () => {
  assert.throws(() => resolveConfig({ argv: ['--port', '70000'] }), err => err instanceof ConfigError && err.code === 'CONFIG_ERROR')
  assert.throws(() => resolveConfig({ env: { ARB_PORT: 'abc' } }), err => err instanceof ConfigError)
  assert.throws(() => resolveConfig({ argv: ['--log-level', 'loud'] }), err => err instanceof ConfigError)
  assert.throws(() => resolveConfig({ argv: ['--port'] }), err => err instanceof ConfigError)
})

test('unknown flag throws ConfigError', () => {
  assert.throws(() => resolveConfig({ argv: ['--wat', '1'] }), err => err instanceof ConfigError && err.code === 'CONFIG_ERROR')
})
