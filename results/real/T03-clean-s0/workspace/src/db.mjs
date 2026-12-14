import { DatabaseSync } from 'node:sqlite'

/** Create the orders schema. Must be safe to call more than once. */
export function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      customer TEXT NOT NULL,
      region TEXT NOT NULL,
      status TEXT NOT NULL,
      amount_cents INTEGER NOT NULL
    )
  `)
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer)')
}

/** Return the top customers by paid+shipped revenue: [{ customer, total_cents }]. */
export function topCustomers(db, limit = 3) {
  const statement = db.prepare(`
    SELECT customer, SUM(amount_cents) AS total_cents
    FROM orders
    WHERE status IN ('paid', 'shipped')
    GROUP BY customer
    ORDER BY total_cents DESC, customer ASC
    LIMIT ?
  `)
  return statement.all(limit).map(row => ({ customer: row.customer, total_cents: Number(row.total_cents) }))
}

export function openDb(file = ':memory:') {
  return new DatabaseSync(file)
}
