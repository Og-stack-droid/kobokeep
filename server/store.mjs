// Public storefronts, customer accounts and orders. Money never passes through this
// server: customers pay the store's own bank account or payment link.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { reduce, lineTotal } from '../src/core.ts'

export function storeRoutes({ db, auth, fail, throttle, str, opt, hash, sha }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stores(shop_id INTEGER PRIMARY KEY, slug TEXT UNIQUE, published INTEGER, about TEXT, phone TEXT,
      bank TEXT, account_name TEXT, account_number TEXT, pay_link TEXT);
    CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY, phone TEXT UNIQUE, name TEXT, salt BLOB, hash BLOB);
    CREATE TABLE IF NOT EXISTS customer_tokens(hash TEXT PRIMARY KEY, customer_id INTEGER);
    CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, shop_id INTEGER, customer_id INTEGER, created INTEGER,
      lines TEXT, total INTEGER, status TEXT, method TEXT, note TEXT, payment_ref TEXT);
  `)

  const customer = req => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '')
    return db.prepare('SELECT c.* FROM customer_tokens t JOIN customers c ON c.id=t.customer_id WHERE t.hash=?').get(sha(token)) || fail(401, 'Please sign in')
  }
  const session = c => {
    const token = randomBytes(32).toString('hex')
    db.prepare('INSERT INTO customer_tokens VALUES(?,?)').run(sha(token), c.id)
    return { token, name: c.name, phone: c.phone }
  }
  const phoneOf = v => {
    const p = String(v || '').replace(/[\s-]/g, '')
    if (!/^\+?\d{7,15}$/.test(p)) fail(400, 'Enter a valid phone number')
    return p
  }
  const catalogue = shopId => {
    const events = db.prepare('SELECT body FROM events WHERE shop_id=? ORDER BY seq').all(shopId).map(r => JSON.parse(r.body))
    return reduce(events).products
  }
  const published = slug => db.prepare('SELECT s.*, h.name FROM stores s JOIN shops h ON h.id=s.shop_id WHERE s.slug=? AND s.published=1')
    .get(String(slug || '').toLowerCase()) || fail(404, 'Store not found')
  const view = o => ({
    id: o.id, created: o.created, lines: JSON.parse(o.lines), total: o.total, status: o.status, method: o.method, note: o.note,
    paymentRef: o.payment_ref, ref: o.id.slice(0, 8).toUpperCase(),
  })
  const payment = s => ({ bank: s.bank, accountName: s.account_name, accountNumber: s.account_number, payLink: s.pay_link })
  const owner = req => {
    const me = auth(req)
    if (me.role !== 'owner') fail(403, 'Only the owner can do this')
    return me
  }
  const transaction = work => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = work(); db.exec('COMMIT'); return result } catch (e) { db.exec('ROLLBACK'); throw e }
  }

  return {
    '/api/stores': b => {
      const q = String(b.q || '').trim().slice(0, 60).replace(/[\\%_]/g, '\\$&')
      const rows = db.prepare(`SELECT h.name, s.slug, s.about FROM stores s JOIN shops h ON h.id=s.shop_id
        WHERE s.published=1 AND (h.name LIKE ? ESCAPE '\\' OR s.slug LIKE ? ESCAPE '\\') ORDER BY h.name LIMIT 30`).all(`%${q}%`, `%${q}%`)
      return { stores: rows }
    },
    '/api/store': b => {
      const s = published(b.slug)
      return {
        name: s.name, slug: s.slug, about: s.about, phone: s.phone,
        // Cost price and exact stock stay private.
        products: [...catalogue(s.shop_id).values()].map(p => ({ id: p.id, name: p.name, price: p.price, available: p.stock > 0 })),
      }
    },
    '/api/customer/register': (b, req) => {
      throttle('creg:' + req.socket.remoteAddress, 100)
      const phone = phoneOf(b.phone)
      if (!str(b.name, 60)) fail(400, 'Enter your name')
      if (!str(b.password, 200) || b.password.length < 8) fail(400, 'Password needs 8 or more characters')
      if (db.prepare('SELECT 1 FROM customers WHERE phone=?').get(phone)) fail(409, 'This phone number already has an account. Sign in instead.')
      const salt = randomBytes(16)
      const id = db.prepare('INSERT INTO customers(phone,name,salt,hash) VALUES(?,?,?,?)').run(phone, b.name.trim(), salt, hash(b.password, salt)).lastInsertRowid
      return session({ id, phone, name: b.name.trim() })
    },
    '/api/customer/login': b => {
      const phone = phoneOf(b.phone)
      throttle('clogin:' + phone, 8)
      const c = db.prepare('SELECT * FROM customers WHERE phone=?').get(phone)
      if (!c || !timingSafeEqual(hash(String(b.password || ''), c.salt), c.hash)) fail(401, 'Wrong phone number or password')
      return session(c)
    },
    '/api/order/create': (b, req) => {
      const c = customer(req)
      throttle('order:' + c.id, 20)
      const s = published(b.slug)
      if (!Array.isArray(b.items) || !b.items.length || b.items.length > 50) fail(400, 'Your cart is empty')
      if (!opt(b.note, 200)) fail(400, 'Note is too long')
      if (new Set(b.items.map(i => i?.id)).size !== b.items.length) fail(400, 'Duplicate item')
      const products = catalogue(s.shop_id)
      // Prices come from the store's records, never from the customer's device.
      const lines = b.items.map(i => {
        const p = products.get(i?.id)
        if (!p || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 1000) fail(400, 'An item is no longer available')
        if (p.stock < i.qty) fail(409, `Not enough stock for ${p.name}`)
        return { productId: p.id, name: p.name, qty: i.qty, price: p.price, cost: p.cost }
      })
      const id = randomUUID()
      db.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(id, s.shop_id, c.id, Date.now(), JSON.stringify(lines), lineTotal(lines), 'pending', 'transfer', b.note, '')
      return { id }
    },
    '/api/order/mine': (_b, req) => {
      const c = customer(req)
      const rows = db.prepare(`SELECT o.*, h.name store, s.bank, s.account_name, s.account_number, s.pay_link FROM orders o
        JOIN shops h ON h.id=o.shop_id JOIN stores s ON s.shop_id=o.shop_id WHERE o.customer_id=? ORDER BY o.created DESC LIMIT 50`).all(c.id)
      return {
        orders: rows.map(o => {
          const v = view(o)
          return { ...v, lines: v.lines.map(({ cost, ...l }) => l), store: o.store, payment: o.status === 'pending' ? payment(o) : null }
        }),
      }
    },
    '/api/order/paid': (b, req) => {
      const c = customer(req)
      if (!str(b.paymentRef, 80)) fail(400, 'Enter the sender name or transaction reference')
      const done = db.prepare("UPDATE orders SET status='claimed', method=?, payment_ref=? WHERE id=? AND customer_id=? AND status='pending'")
        .run(b.method === 'card' ? 'card' : 'transfer', b.paymentRef.trim(), String(b.id), c.id)
      if (!done.changes) fail(409, 'This order cannot be changed')
      return { ok: true }
    },
    '/api/shop/store': (b, req) => {
      const me = owner(req)
      const current = db.prepare('SELECT * FROM stores WHERE shop_id=?').get(me.shop_id)
      if (!b.save) return { store: current ? { slug: current.slug, published: !!current.published, about: current.about, phone: current.phone, ...payment(current) } : null }
      const slug = String(b.slug || '').trim().toLowerCase()
      if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(slug)) fail(400, 'Link name: 3 to 40 letters, numbers or hyphens')
      for (const [key, max] of [['about', 300], ['phone', 30], ['bank', 60], ['accountName', 80], ['accountNumber', 30], ['payLink', 300]])
        if (!opt(b[key], max)) fail(400, 'A field is missing or too long')
      if (b.payLink) {
        let link
        try { link = new URL(b.payLink) } catch { fail(400, 'Payment link must be a full https:// address') }
        if (link.protocol !== 'https:') fail(400, 'Payment link must start with https://')
      }
      if (b.published && !b.payLink && !(b.bank && b.accountName && b.accountNumber)) fail(400, 'Add bank details or a payment link first')
      // A stolen session must not be enough to redirect customers' money.
      throttle('payee:' + me.id, 10)
      if (!timingSafeEqual(hash(String(b.password || ''), me.salt), me.hash)) fail(403, 'Wrong password')
      if (db.prepare('SELECT 1 FROM stores WHERE slug=? AND shop_id<>?').get(slug, me.shop_id)) fail(409, 'That link name is taken')
      db.prepare('INSERT OR REPLACE INTO stores VALUES(?,?,?,?,?,?,?,?,?)')
        .run(me.shop_id, slug, b.published ? 1 : 0, b.about, b.phone, b.bank, b.accountName, b.accountNumber, b.payLink)
      return { ok: true }
    },
    '/api/shop/orders': (_b, req) => {
      const me = owner(req)
      const rows = db.prepare('SELECT o.*, c.name customer, c.phone FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.shop_id=? ORDER BY o.created DESC LIMIT 100').all(me.shop_id)
      return { orders: rows.map(o => ({ ...view(o), customer: o.customer, phone: o.phone })) }
    },
    '/api/shop/order': (b, req) => {
      const me = owner(req)
      return transaction(() => {
        const o = db.prepare("SELECT o.*, c.name customer FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=? AND o.shop_id=? AND o.status IN ('pending','claimed')")
          .get(String(b.id), me.shop_id) || fail(409, 'This order was already closed')
        const status = b.action === 'confirm' ? 'confirmed' : b.action === 'cancel' ? 'cancelled' : fail(400, 'Unknown action')
        db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, o.id)
        if (status === 'confirmed') {
          // A confirmed order becomes a normal sale, so stock and reports update on every till.
          const total = o.total
          const event = { id: 'order-' + o.id, ts: Date.now(), type: 'sale.create', actor: me.name,
            data: { id: o.id, lines: JSON.parse(o.lines), paid: total, method: o.method, customer: o.customer } }
          db.prepare('INSERT OR IGNORE INTO events(shop_id,id,body) VALUES(?,?,?)').run(me.shop_id, event.id, JSON.stringify(event))
        }
        return { ok: true }
      })
    },
  }
}
