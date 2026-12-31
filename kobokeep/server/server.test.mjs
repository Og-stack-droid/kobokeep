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

test('storefront, orders and payment confirmation', async () => {
  const boss = await post('/api/register', { shop: 'Web Shop', name: 'Eve', password: 'password1' })
  const rival = await post('/api/register', { shop: 'Rival', name: 'Rex', password: 'password1' })
  await post('/api/sync', { since: 0, events: [product, { id: 'm', ts: 2, type: 'stock.move', data: { productId: 'p1', delta: 3, reason: '' } }] }, boss.token)
  const store = { save: true, slug: 'web-shop', published: true, about: '', phone: '', bank: 'B', accountName: 'Eve', accountNumber: '000', payLink: '' }
  assert.equal((await post('/api/shop/store', { ...store, password: 'wrongpass' }, boss.token)).status, 403)
  assert.equal((await post('/api/shop/store', { ...store, password: 'password1', payLink: 'javascript:alert(1)' }, boss.token)).status, 400)
  assert.equal((await post('/api/shop/store', { ...store, password: 'password1' }, boss.token)).status, 200)
  assert.equal((await post('/api/stores', { q: 'web' })).stores.length, 1)
  assert.equal((await post('/api/stores', { q: '%' })).stores.length, 0)
  const page = await post('/api/store', { slug: 'web-shop' })
  assert.equal(page.products[0].cost, undefined)

  const buyer = await post('/api/customer/register', { phone: '0800 000 0000', name: 'Cy', password: 'password9' })
  const stranger = await post('/api/customer/register', { phone: '08000000001', name: 'Di', password: 'password9' })
  assert.equal((await post('/api/order/create', { slug: 'web-shop', note: '', items: [{ id: 'p1', qty: 4 }] }, buyer.token)).status, 409)
  const { id } = await post('/api/order/create', { slug: 'web-shop', note: '', items: [{ id: 'p1', qty: 2, price: 1 }] }, buyer.token)
  assert.equal((await post('/api/order/mine', {}, buyer.token)).orders[0].total, 1000)
  assert.equal((await post('/api/order/mine', {}, stranger.token)).orders.length, 0)
  assert.equal((await post('/api/order/paid', { id, paymentRef: 'x' }, stranger.token)).status, 409)
  assert.equal((await post('/api/order/paid', { id, paymentRef: 'Cy' }, buyer.token)).status, 200)
  assert.equal((await post('/api/shop/order', { id, action: 'confirm' }, rival.token)).status, 409)
  assert.equal((await post('/api/shop/order', { id, action: 'confirm' }, buyer.token)).status, 401)
  assert.equal((await post('/api/shop/order', { id, action: 'confirm' }, boss.token)).status, 200)
  assert.equal((await post('/api/shop/order', { id, action: 'confirm' }, boss.token)).status, 409)
  const events = (await post('/api/sync', { since: 0, events: [] }, boss.token)).events
  assert.equal(events.filter(e => e.type === 'sale.create').length, 1)
})
