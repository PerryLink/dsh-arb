# orders-db

`migrate(db)` must be idempotent (create table/index with IF NOT EXISTS).
`topCustomers(db, limit)` ranks customers by the sum of `amount_cents` over rows whose status is `paid` or `shipped`, descending, ties by customer name ascending. Rows with status `cancelled` or `refunded` are excluded.

Run with `node --test tests/db.test.mjs` (Node >= 22.5 with `node:sqlite`).
