import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readFile as read } from 'node:fs/promises'
import { dirname, join, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { storeRoutes } from './store.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
const hash = (pw, salt) => scryptSync(pw, salt, 32)
const sha = t => createHash('sha256').update(t).digest('hex')
const str = (v, max = 80) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const opt = (v, max) => typeof v === 'string' && v.length <= max
const num = v => Number.isFinite(v) && Math.abs(v) < 1e12
const amount = v => Number.isInteger(v) && v >= 0 && v < 1e12
const line = l => l && str(l.productId) && str(l.name) && num(l.qty) && l.qty > 0 && amount(l.price) && amount(l.cost)

const rules = {
  'product.save': d => str(d.id) && str(d.name) && opt(d.barcode, 40) && amount(d.price) && amount(d.cost) && num(d.lowAt),
  'stock.move': d => str(d.productId) && num(d.delta) && opt(d.reason, 80),
  'sale.create': d => str(d.id) && Array.isArray(d.lines) && d.lines.length > 0 && d.lines.length <= 200 && d.lines.every(line)
    && amount(d.paid) && ['cash', 'transfer', 'card', 'credit'].includes(d.method) && opt(d.customer, 80),
  'sale.void': d => str(d.saleId),
  'debt.pay': d => str(d.customer) && amount(d.amount),
}
const ownerOnly = new Set(['product.save', 'stock.move', 'sale.void'])
const valid = e => e && str(e.id) && Number.isInteger(e.ts) && e.ts > 0 && Object.hasOwn(rules, e.type) && e.data && rules[e.type](e.data)

export function createApp(dbPath = process.env.DB_PATH || 'data/kobokeep.db') {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE IF NOT EXISTS shops(id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT);
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, shop_id INTEGER, name TEXT COLLATE NOCASE, role TEXT, salt BLOB, hash BLOB, UNIQUE(shop_id, name));
    CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY, user_id INTEGER);
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, shop_id INTEGER, id TEXT, body TEXT, UNIQUE(shop_id, id));
  `)
  const attempts = new Map()
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
  const throttle = (key, max) => {
    const now = Date.now()
    const recent = (attempts.get(key) || []).filter(t => now - t < 15 * 60000)
    if (recent.length >= max) fail(429, 'Too many attempts. Try again later.')
    attempts.set(key, [...recent, now])
  }
  const checkUser = b => {
    if (!str(b.name, 40)) fail(400, 'Enter a name')
    if (!str(b.password, 200) || b.password.length < 8) fail(400, 'Password needs 8 or more characters')
  }
  const addUser = (shopId, b, role) => {
    const salt = randomBytes(16)
    return Number(db.prepare('INSERT INTO users(shop_id,name,role,salt,hash) VALUES(?,?,?,?,?)')
      .run(shopId, b.name.trim(), role, salt, hash(b.password, salt)).lastInsertRowid)
  }
  const issue = userId => {
    const token = randomBytes(32).toString('hex')
    db.prepare('INSERT INTO tokens VALUES(?,?)').run(sha(token), userId)
    const u = db.prepare('SELECT u.name, u.role, s.code shopCode, s.name shopName FROM users u JOIN shops s ON s.id=u.shop_id WHERE u.id=?').get(userId)
    return { token, ...u }
  }
  const auth = req => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '')
    return db.prepare('SELECT u.* FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=?').get(sha(token)) || fail(401, 'Please sign in again')
  }

  const routes = {
    '/api/register': (b, req) => {
      throttle('reg:' + req.socket.remoteAddress, 20)
      if (!str(b.shop)) fail(400, 'Enter a shop name')
      checkUser(b)
      const code = randomBytes(4).toString('hex').toUpperCase()
      const shopId = Number(db.prepare('INSERT INTO shops(code,name) VALUES(?,?)').run(code, b.shop.trim()).lastInsertRowid)
      return issue(addUser(shopId, b, 'owner'))
    },
    '/api/login': (b, req) => {
      const code = String(b.shopCode || '').trim().toUpperCase()
      const name = String(b.name || '').trim()
      const key = `login:${code}:${name.toLowerCase()}`
      throttle(key, 8)
      const u = db.prepare('SELECT u.* FROM users u JOIN shops s ON s.id=u.shop_id WHERE s.code=? AND u.name=?').get(code, name)
      if (!u || !timingSafeEqual(hash(String(b.password || ''), u.salt), u.hash)) fail(401, 'Wrong shop code, name or password')
      attempts.delete(key)
      return issue(u.id)
    },
    '/api/staff': (b, req) => {
      const me = auth(req)
      if (me.role !== 'owner') fail(403, 'Only the owner can add staff')
      checkUser(b)
      if (db.prepare('SELECT 1 FROM users WHERE shop_id=? AND name=?').get(me.shop_id, b.name.trim())) fail(409, 'That name is taken')
      addUser(me.shop_id, b, 'staff')
      return { ok: true }
    },
    '/api/sync': (b, req) => {
      const me = auth(req)
      if (!Array.isArray(b.events) || b.events.length > 500 || !Number.isInteger(b.since)) fail(400, 'Bad sync request')
      const rejected = []
      const insert = db.prepare('INSERT OR IGNORE INTO events(shop_id,id,body) VALUES(?,?,?)')
      for (const e of b.events) {
        if (!valid(e) || (me.role !== 'owner' && ownerOnly.has(e.type))) { if (str(e?.id)) rejected.push(e.id); continue }
        // The server, not the device, decides who made a change.
        insert.run(me.shop_id, e.id, JSON.stringify({ id: e.id, ts: e.ts, type: e.type, data: e.data, actor: me.name }))
      }
      const rows = db.prepare('SELECT seq, body FROM events WHERE shop_id=? AND seq>? ORDER BY seq LIMIT 1001').all(me.shop_id, b.since)
      const page = rows.slice(0, 1000)
      return { events: page.map(r => JSON.parse(r.body)), cursor: page.at(-1)?.seq ?? b.since, more: rows.length > 1000, rejected }
    },
  }

  Object.assign(routes, storeRoutes({ db, auth, fail, throttle, str, opt, hash, sha }))

  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' }

  return createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-headers', 'authorization, content-type')
    res.setHeader('x-content-type-options', 'nosniff')
    const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
    try {
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
      const { pathname } = new URL(req.url, 'http://x')
      if (pathname.startsWith('/api/')) {
        const route = req.method === 'POST' && Object.hasOwn(routes, pathname) && routes[pathname]
        if (!route) return send(404, { error: 'Not found' })
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          if ((size += chunk.length) > 2e6) fail(413, 'Request too large')
          chunks.push(chunk)
        }
        let body
        try { body = JSON.parse(Buffer.concat(chunks)) } catch { fail(400, 'Bad JSON') }
        return send(200, route(body || {}, req))
      }
      const file = join(root, pathname === '/' ? 'index.html' : pathname)
      if (!file.startsWith(root + sep)) return send(404, { error: 'Not found' })
      const data = await read(file).catch(() => null)
      if (!data) return send(404, { error: 'Not found' })
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' })
      res.end(data)
    } catch (e) {
      if (!e.status) console.error(e)
      send(e.status || 500, { error: e.status ? e.message : 'Server error' })
    }
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT || 8787
  createApp().listen(port, () => console.log(`Kobokeep running on http://localhost:${port}`))
}
