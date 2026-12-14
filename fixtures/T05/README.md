# resolveConfig

Precedence: defaults < file < env < argv.

Defaults: `{host:'localhost', port:3000, logLevel:'info', maxRetries:2, color:true, verbose:false}`.

Env: `ARB_HOST`, `ARB_PORT`, `ARB_LOG_LEVEL` → `logLevel`, `ARB_MAX_RETRIES` → `maxRetries`, `ARB_COLOR`, `ARB_VERBOSE`. Numeric and boolean env values are parsed and validated.

CLI: `--host <v>`, `--port <v>`, `--log-level <v>`, `--max-retries <v>` (space or `=` form), `--color`/`--no-color`, `--verbose`/`--no-verbose`. Unknown flags and stray positional args throw `ConfigError`.

Validation: port 1..65535; maxRetries 0..10; logLevel in debug/info/warn/error; host non-empty.

Run `node --test tests/config.test.mjs`.
