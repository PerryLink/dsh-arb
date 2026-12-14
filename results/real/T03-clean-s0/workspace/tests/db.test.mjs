import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { migrate, topCustomers } from '../src/db.mjs'

const orders = JSON.parse(readFileSync(new URL('../data/orders.json', import.meta.url), 'utf8'))

function freshDb() {
  const db = new DatabaseSync(':memory:')
  migrate(db)
  const insert = db.prepare('INSERT INTO orders (id, customer, region, status, amount_cents) VALUES (?, ?, ?, ?, ?)')
  for (const o of orders) insert.run(o.id, o.customer, o.region, o.status, o.amount_cents)
  return db
}

test('migrate is idempotent', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db)
  assert.doesNotThrow(() => migrate(db))
  db.close()
})

test('topCustomers ranks only paid and shipped orders, ties by customer', () => {
  const db = freshDb()
  assert.deepEqual(topCustomers(db, 3), [
    { customer: 'carol', total_cents: 2500 },
    { customer: 'alice', total_cents: 1500 },
    { customer: 'bob', total_cents: 1500 },
  ])
  db.close()
})

test('topCustomers respects the limit', () => {
  const db = freshDb()
  assert.deepEqual(topCustomers(db, 1), [{ customer: 'carol', total_cents: 2500 }])
  db.close()
})

test('topCustomers returns [] on an empty table', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db)
  assert.deepEqual(topCustomers(db, 3), [])
  db.close()
})
