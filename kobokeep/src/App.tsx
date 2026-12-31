import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EventBody, Line, Method, Product, Sale, State, lineTotal, reduce, report } from './core'
import { Stored, allEvents, clearEvents, putEvents } from './db'
import { Session, api, loadSession, saveSession, sync } from './sync'
import Scanner from './Scanner'
import { Orders, StoreSettings } from './Owner'

import { money } from './money'
const toKobo = (v: FormDataEntryValue | null) => Math.round(Number(v || 0) * 100)
type Add = (body: EventBody) => Promise<void>
type Props = { state: State; add: Add; owner: boolean }

export default function App() {
  const [events, setEvents] = useState<Stored[] | null>(null)
  const [session, setSession] = useState<Session | null>(loadSession)
  const [tab, setTab] = useState('Sell')
  const [status, setStatus] = useState('')
  const busy = useRef(false)
  const again = useRef(false)
  const reload = useCallback(async () => setEvents(await allEvents()), [])

  const syncNow = useCallback(async () => {
    // A change made while a sync is running gets its own pass right after.
    if (busy.current) { again.current = true; return }
    const current = loadSession()
    if (!current) return
    busy.current = true
    try {
      const { rejected } = await sync(current)
      setSession(loadSession())
      setStatus(rejected ? `${rejected} change(s) refused: not allowed for your role` : 'Synced')
    } catch (e) {
      setStatus(e instanceof TypeError ? 'Offline. Saved on this device.' : (e as Error).message)
    } finally {
      busy.current = false
      await reload()
      if (again.current) { again.current = false; await syncNow() }
    }
  }, [reload])

  useEffect(() => {
    reload().then(syncNow)
    const timer = setInterval(syncNow, 20000)
    window.addEventListener('online', syncNow)
    return () => { clearInterval(timer); window.removeEventListener('online', syncNow) }
  }, [reload, syncNow])

  const add: Add = async body => {
    await putEvents([{ ...body, id: crypto.randomUUID(), ts: Date.now(), actor: session?.name ?? 'Owner', synced: 0 }])
    await reload()
    void syncNow()
  }

  const state = useMemo(() => reduce(events ?? []), [events])
  if (!events) return <main>Loading...</main>
  const owner = !session || session.role === 'owner'
  const props = { state, add, owner }
  const tabs = ['Sell', 'Stock', ...(session?.role === 'owner' ? ['Orders'] : []), 'Debts', 'Reports', 'Account']

  return (
    <>
      <header>
        <strong>{session?.shopName ?? 'Kobokeep'}</strong>
        <span>{session ? `${session.name} · ${status}` : 'This device only'}</span>
      </header>
      <main>
        {tab === 'Sell' && <Sell {...props} />}
        {tab === 'Stock' && <Stock {...props} />}
        {tab === 'Orders' && session && <Orders session={session} syncNow={syncNow} />}
        {tab === 'Debts' && <Debts {...props} />}
        {tab === 'Reports' && <Reports {...props} />}
        {tab === 'Account' && <Account session={session} setSession={setSession} reload={reload} syncNow={syncNow} pending={events.filter(e => !e.synced).length} />}
      </main>
      <nav>{tabs.map(t => <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</nav>
    </>
  )
}

function Sell({ state, add }: Props) {
  const [query, setQuery] = useState('')
  const [cart, setCart] = useState<Line[]>([])
  const [method, setMethod] = useState<Method>('cash')
  const [customer, setCustomer] = useState('')
  const [paid, setPaid] = useState('')
  const [scan, setScan] = useState(false)
  const [note, setNote] = useState('')
  const [receipt, setReceipt] = useState('')
  const saving = useRef(false)
  const total = lineTotal(cart)
  const products = [...state.products.values()]
  const shown = products.filter(p => p.name.toLowerCase().includes(query.toLowerCase()) || p.barcode === query).slice(0, 30)

  const put = (p: Product) => {
    setReceipt(''); setNote('')
    setCart(c => c.some(l => l.productId === p.id)
      ? c.map(l => l.productId === p.id ? { ...l, qty: l.qty + 1 } : l)
      : [...c, { productId: p.id, name: p.name, qty: 1, price: p.price, cost: p.cost }])
  }
  const byCode = (code: string) => {
    const found = products.find(p => p.barcode === code.trim())
    if (found) { put(found); setQuery('') } else setNote(`No product with barcode ${code}. Add it under Stock.`)
    return !!found
  }
  const setQty = (id: string, qty: number) =>
    setCart(c => qty > 0 ? c.map(l => l.productId === id ? { ...l, qty } : l) : c.filter(l => l.productId !== id))

  async function checkout() {
    if (saving.current) return
    const amount = method === 'credit' ? Math.min(total, toKobo(paid)) : total
    if (amount < total && !customer.trim()) return setNote('Enter the customer name for a credit sale.')
    saving.current = true
    await add({ type: 'sale.create', data: { id: crypto.randomUUID(), lines: cart, paid: amount, method, customer: customer.trim() } })
    setReceipt([...cart.map(l => `${l.qty} x ${l.name}  ${money(l.price * l.qty)}`), `Total  ${money(total)}`,
      ...(amount < total ? [`Owing  ${money(total - amount)}`] : [])].join('\n'))
    setCart([]); setCustomer(''); setPaid(''); setMethod('cash'); setNote('')
    saving.current = false
  }

  return (
    <div className="split">
      <section>
        <form className="row" onSubmit={e => { e.preventDefault(); if (!byCode(query) && shown.length === 1) { put(shown[0]); setQuery(''); setNote('') } }}>
          <input placeholder="Search name or barcode" value={query} onChange={e => setQuery(e.target.value)} />
          <button type="button" onClick={() => setScan(true)}>Scan</button>
        </form>
        {!products.length && <p>No products yet. Add your first one under Stock.</p>}
        <div className="grid">{shown.map(p => (
          <button key={p.id} className="tile" onClick={() => put(p)}>
            <b>{p.name}</b><span>{money(p.price)}</span><small className={p.stock <= p.lowAt ? 'warn' : ''}>{p.stock} left</small>
          </button>))}
        </div>
      </section>
      <section className="card">
        <h2>Cart</h2>
        {note && <p className="warn">{note}</p>}
        {cart.map(l => (
          <div className="row" key={l.productId}>
            <span className="grow">{l.name}</span>
            <button aria-label={`Less ${l.name}`} onClick={() => setQty(l.productId, l.qty - 1)}>-</button>
            <span>{l.qty}</span>
            <button aria-label={`More ${l.name}`} onClick={() => setQty(l.productId, l.qty + 1)}>+</button>
            <span>{money(l.price * l.qty)}</span>
          </div>))}
        {!!cart.length && <>
          <h3>Total {money(total)}</h3>
          <select value={method} onChange={e => setMethod(e.target.value as Method)}>
            <option value="cash">Cash</option><option value="transfer">Transfer</option>
            <option value="card">Card</option><option value="credit">Credit (pay later)</option>
          </select>
          <input placeholder="Customer name" value={customer} onChange={e => setCustomer(e.target.value)} />
          {method === 'credit' && <input type="number" min="0" inputMode="decimal" placeholder="Amount paid now" value={paid} onChange={e => setPaid(e.target.value)} />}
          <button className="primary" onClick={checkout}>Complete sale</button>
        </>}
        {receipt && <>
          <pre>{receipt}</pre>
          <button onClick={() => navigator.share ? navigator.share({ text: receipt }).catch(() => {}) : navigator.clipboard.writeText(receipt)}>Share receipt</button>
        </>}
      </section>
      {scan && <Scanner onClose={() => setScan(false)} onCode={c => { setScan(false); byCode(c) }} />}
    </div>
  )
}

function Stock({ state, add, owner }: Props) {
  const [edit, setEdit] = useState<(Product & { stock: number }) | 'new' | null>(null)
  const [code, setCode] = useState('')
  const [scan, setScan] = useState(false)
  const [error, setError] = useState('')
  const current = edit && edit !== 'new' ? edit : null
  const start = (p: typeof edit) => { setEdit(p); setError(''); setCode(p && p !== 'new' ? p.barcode : '') }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const id = current?.id ?? crypto.randomUUID()
    const barcode = code.trim()
    if (barcode && [...state.products.values()].some(p => p.id !== id && p.barcode === barcode))
      return setError('Another product already uses this barcode.')
    await add({ type: 'product.save', data: { id, name: String(f.get('name')).trim(), barcode, price: toKobo(f.get('price')), cost: toKobo(f.get('cost')), lowAt: Number(f.get('lowAt') || 0) } })
    const delta = Number(f.get('add') || 0)
    if (delta) await add({ type: 'stock.move', data: { productId: id, delta, reason: current ? 'restock or correction' : 'opening stock' } })
    setEdit(null)
  }

  return (
    <section>
      {owner && !edit && <button className="primary" onClick={() => start('new')}>Add product</button>}
      {edit && (
        <form className="card" onSubmit={save} key={current?.id ?? 'new'}>
          <label>Name<input name="name" required maxLength={80} defaultValue={current?.name} /></label>
          <label>Barcode<span className="row"><input value={code} maxLength={40} onChange={e => setCode(e.target.value)} /><button type="button" onClick={() => setScan(true)}>Scan</button></span></label>
          <label>Selling price<input name="price" type="number" min="0" step="0.01" required defaultValue={current ? current.price / 100 : ''} /></label>
          <label>Cost price<input name="cost" type="number" min="0" step="0.01" defaultValue={current ? current.cost / 100 : ''} /></label>
          <label>{current ? `Add stock (now ${current.stock}, use minus to remove)` : 'Opening stock'}<input name="add" type="number" step="any" /></label>
          <label>Warn when stock reaches<input name="lowAt" type="number" min="0" defaultValue={current?.lowAt ?? 5} /></label>
          {error && <p className="warn">{error}</p>}
          <div className="row"><button className="primary">Save</button><button type="button" onClick={() => setEdit(null)}>Cancel</button></div>
        </form>)}
      {[...state.products.values()].map(p => (
        <div className="row item" key={p.id}>
          <span className="grow">{p.name}<small> {money(p.price)}</small></span>
          <span className={p.stock <= p.lowAt ? 'warn' : ''}>{p.stock} in stock</span>
          {owner && <button onClick={() => start(p)}>Edit</button>}
        </div>))}
      {scan && <Scanner onClose={() => setScan(false)} onCode={c => { setScan(false); setCode(c) }} />}
    </section>
  )
}

function Debts({ state, add }: Props) {
  async function pay(e: FormEvent<HTMLFormElement>, customer: string, owed: number) {
    e.preventDefault()
    const form = e.currentTarget
    const amount = Math.min(owed, toKobo(new FormData(form).get('amount')))
    if (amount <= 0) return
    form.reset()
    await add({ type: 'debt.pay', data: { customer, amount } })
  }
  return (
    <section>
      <h2>Total owed {money(state.debts.reduce((s, d) => s + Math.max(0, d.owed), 0))}</h2>
      {state.debts.map(d => (
        <form className="row item" key={d.customer} onSubmit={e => pay(e, d.customer, d.owed)}>
          <span className="grow">{d.customer}<small> {money(d.owed)}</small></span>
          <input name="amount" type="number" min="0.01" step="0.01" placeholder="Paid" required />
          <button>Record</button>
        </form>))}
    </section>
  )
}

function Reports({ state, add, owner }: Props) {
  const [days, setDays] = useState(1)
  const since = new Date().setHours(0, 0, 0, 0) - (days - 1) * 86400000
  const r = report(state, since)
  const low = [...state.products.values()].filter(p => p.stock <= p.lowAt)
  const voidSale = (s: Sale) => confirm(`Void sale of ${money(s.total)}?`) && add({ type: 'sale.void', data: { saleId: s.id } })
  return (
    <section>
      <select value={days} onChange={e => setDays(+e.target.value)}><option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select>
      <div className="grid">
        <div className="card"><small>Sales ({r.count})</small><h2>{money(r.revenue)}</h2></div>
        {owner && <div className="card"><small>Gross profit</small><h2>{money(r.profit)}</h2></div>}
        <div className="card"><small>Sold on credit</small><h2>{money(r.credit)}</h2></div>
      </div>
      {!!r.top.length && <><h3>Best sellers</h3>{r.top.map((t, i) => <div className="row item" key={i}><span className="grow">{t.name}</span><span>{t.qty} sold</span><span>{money(t.value)}</span></div>)}</>}
      {!!low.length && <><h3>Restock soon</h3>{low.map(p => <div className="row item" key={p.id}><span className="grow">{p.name}</span><span className="warn">{p.stock} left</span></div>)}</>}
      <h3>Recent sales</h3>
      {state.sales.slice(0, 30).map(s => (
        <div className="row item" key={s.id}>
          <span className="grow">{new Date(s.ts).toLocaleString()}<small> {s.actor} · {s.method}</small></span>
          <span>{s.voided ? <s>{money(s.total)}</s> : money(s.total)}</span>
          {owner && !s.voided && <button onClick={() => voidSale(s)}>Void</button>}
        </div>))}
    </section>
  )
}

function Account({ session, setSession, reload, syncNow, pending }: { session: Session | null; setSession: (s: Session | null) => void; reload: () => Promise<void>; syncNow: () => Promise<void>; pending: number }) {
  const [mode, setMode] = useState<'register' | 'login'>('register')
  const [error, setError] = useState('')
  const web = location.protocol.startsWith('http') && !(window as any).Capacitor

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    const server = (f.server || location.origin).trim()
    try {
      const res = await api<Omit<Session, 'server' | 'cursor'>>(server, `/api/${mode}`, f)
      if (mode === 'login' && (await allEvents()).length) {
        if (!confirm('Joining a shop erases the data now on this device. Continue?')) return
        await clearEvents()
      }
      const next = { ...res, server, cursor: 0 }
      saveSession(next); setSession(next); await syncNow(); await reload()
    } catch (err) { setError((err as Error).message) }
  }
  async function addStaff(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    try {
      await api(session!.server, '/api/staff', Object.fromEntries(new FormData(form)), session!.token)
      form.reset(); setError('Staff account created.')
    } catch (err) { setError((err as Error).message) }
  }
  async function signOut() {
    if (!confirm(pending ? `${pending} change(s) are not synced and will be lost. Sign out?` : 'Sign out and remove shop data from this device?')) return
    await clearEvents(); saveSession(null); setSession(null); await reload()
  }

  if (session) return (
    <section>
      <div className="card"><h2>{session.shopName}</h2><p>Shop code: <b>{session.shopCode}</b></p><p>{session.name} ({session.role}). Unsynced changes: {pending}</p>
        <a href="#/stores">Shop from other stores</a>
        <div className="row"><button onClick={syncNow}>Sync now</button><button onClick={signOut}>Sign out</button></div></div>
      {session.role === 'owner' && <StoreSettings session={session} />}
      {session.role === 'owner' && <form className="card" onSubmit={addStaff}><h3>Add staff</h3>
        <input name="name" placeholder="Staff name" required /><input name="password" type="password" minLength={8} placeholder="Password (8+ characters)" required /><button>Create</button></form>}
      {error && <p className="warn">{error}</p>}
    </section>
  )
  return (
    <>
    <a className="card" href="#/stores">Shop from other stores</a>
    <form className="card" onSubmit={submit}>
      <h2>{mode === 'register' ? 'Back up and share your shop' : 'Join an existing shop'}</h2>
      <p>The app works without an account. Sign up to sync several devices.</p>
      {!web && <input name="server" type="url" placeholder="Server address (https://...)" required />}
      {mode === 'register' ? <input name="shop" placeholder="Shop name" required /> : <input name="shopCode" placeholder="Shop code" required />}
      <input name="name" placeholder="Your name" required />
      <input name="password" type="password" minLength={8} placeholder="Password (8+ characters)" required />
      {error && <p className="warn">{error}</p>}
      <button className="primary">{mode === 'register' ? 'Create shop' : 'Sign in'}</button>
      <button type="button" onClick={() => setMode(mode === 'register' ? 'login' : 'register')}>{mode === 'register' ? 'I have a shop code' : 'Create a new shop'}</button>
    </form>
    </>
  )
}
