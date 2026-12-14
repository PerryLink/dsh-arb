# parseConfig grammar

- One `KEY=value` per line; `\r\n` accepted. Blank lines and lines whose first non-space character is `#` are ignored.
- Key: trimmed, matches `[A-Za-z_][A-Za-z0-9_.-]*`; otherwise `ParseError` with the 1-based line number.
- A non-empty line without `=` throws `ParseError`.
- Unquoted value: trimmed; an unquoted `#` starts a comment and the rest of the line is discarded.
- Double-quoted value: supports escapes `\"`, `\\`, `\n`, `\t`; other escapes throw; must close; text after the closing quote may only be whitespace or a `#` comment.
- Single-quoted value: literal (no escapes); same trailing rule.
- Duplicate keys keep the last value.

Run `node --test tests/parse.test.mjs`.
