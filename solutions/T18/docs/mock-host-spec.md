# ARB mock plugin host contract (v0.1)

This benchmark runs plugin tasks against a deterministic offline **mock host** (not the real DSH loader).

A plugin is an ESM package at `plugin/`:

- `package.json`: `name`, `version`, `description` (non-empty), `type: "module"`, `main: "src/index.js"`, `dependencies: {}`, and
  `dsh: { "arbMockHost": "0.1", "permissions": [...] }`.
- `src/index.js` exports:
  - `name`: non-empty string;
  - `inject`: array of strings (use `[]`);
  - `apply(ctx, config)`: registers tool(s) through `ctx.tools.register({ name, description, parameters, execute })`.

Host API:

- `ctx.tools.register(descriptor)`: `name` string, `description` string, `parameters` JSON-Schema-like object (`type: "object"`, `properties`, `required`), `execute(args, ctx)` async or sync function returning a JSON value. Duplicate names throw.
- `ctx.fs.readFile(file_path)`: reads a UTF-8 file relative to the workspace root. Missing file throws an Error with `code = "ENOENT"`; path outside the workspace throws `code = "EACCES"`; empty path throws `code = "EINVAL"`.
- `ctx.logger`: no-op logger.

Error convention: a tool signals a domain error by throwing an Error whose `code` is one of the documented codes for the task (e.g. `INVALID_ARGS`, `FILE_NOT_FOUND`, `PATH_NOT_FOUND`, `UNKNOWN_COLUMN`, `INVALID_JSON`). The host compares the code, not the message.

Constraints: no network APIs (`fetch`, `node:http`, `node:https`, `XMLHttpRequest`), no external dependencies, no filesystem access outside `ctx.fs.readFile` (the host does not provide write APIs).
