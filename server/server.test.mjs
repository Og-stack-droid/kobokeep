import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from './server.mjs'

let app, url
before(async () => { app = createApp(':memory:'); await new Promise(r => app.listen(0, r)); url = `http://localhost:${app.address().port}` })
after(() => app.close())
const post = async (path, body, token) => {
  const res = await fetch(url + path, { method: 'POST', body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} })
  return { status: res.status, ...(await res.json()) }
}
const product = { id: 'e1', ts: 1, type: 'product.save', actor: 'spoof', data: { id: 'p1', name: 'Milk', barcode: '', price: 500, cost: 300, lowAt: 2 } }

test('sync, roles, isolation and validation', async () => {
  const owner = await post('/api/register', { shop: 'A', name: 'Ada', password: 'password1' })
  const other = await post('/api/register', { shop: 'B', name: 'Ben', password: 'password1' })
  await post('/api/sync', { since: 0, events: [product] }, owner.token)
  await post('/api/sync', { since: 0, events: [product] }, owner.token)
  const pulled = await post('/api/sync', { since: 0, events: [] }, owner.token)
  assert.equal(pulled.events.length, 1)
  assert.equal(pulled.events[0].actor, 'Ada')
  assert.equal((await post('/api/sync', { since: 0, events: [] }, other.token)).events.length, 0)

  await post('/api/staff', { name: 'Sam', password: 'password2' }, owner.token)
  const staff = await post('/api/login', { shopCode: owner.shopCode, name: 'sam', password: 'password2' })
  const res = await post('/api/sync', { since: 0, events: [{ ...product, id: 'e2' }, { id: 'e3', ts: 2, type: 'sale.create', data: { id: 's', lines: [], paid: 0, method: 'cash', customer: '' } }] }, staff.token)
  assert.deepEqual(res.rejected, ['e2', 'e3'])
  assert.equal((await post('/api/staff', { name: 'X', password: 'password3' }, staff.token)).status, 403)
  assert.equal((await post('/api/sync', { since: 0, events: [] }, 'nope')).status, 401)
  assert.equal((await post('/api/login', { shopCode: owner.shopCode, name: 'Ada', password: 'wrongpass' })).status, 401)
})
