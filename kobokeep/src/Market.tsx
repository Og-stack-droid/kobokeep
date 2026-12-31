import { FormEvent, useCallback, useEffect, useState } from 'react'
import { api } from './sync'
import { money } from './money'

type Customer = { token: string; name: string; phone: string }
const builtIn: string = import.meta.env.VITE_SERVER || ''
const website = location.protocol.startsWith('http') && !(window as any).Capacitor
const load = <T,>(key: string): T | null => JSON.parse(localStorage.getItem(key) || 'null')

export default function Market({ hash }: { hash: string }) {
  const slug = hash.startsWith('#/store/') ? decodeURIComponent(hash.slice(8)) : ''
  const orders = hash === '#/store-orders'
  const [server, setServer] = useState<string>(() => builtIn || (website ? location.origin : load<string>('marketServer') || ''))
  const [customer, setCustomerState] = useState<Customer | null>(() => load<Customer>('customer'))
  const setCustomer = (c: Customer | null) => {
    c ? localStorage.setItem('customer', JSON.stringify(c)) : localStorage.removeItem('customer')
    setCustomerState(c)
  }
  const call = useCallback(<T,>(path: string, body: unknown) => api<T>(server, path, body, customer?.token), [server, customer])

  return (
    <>
      <header><strong><a href="#/stores" style={{ color: '#fff' }}>Stores</a></strong><span><a href="#/store-orders" style={{ color: '#fff' }}>My orders</a></span></header>
      <main>
        {!server ? (
          <form className="card" onSubmit={e => { e.preventDefault(); const s = String(new FormData(e.currentTarget).get('server')); localStorage.setItem('marketServer', JSON.stringify(s)); setServer(s) }}>
            <label>Server address<input name="server" type="url" placeholder="https://..." required /></label><button className="primary">Continue</button>
          </form>
        ) : orders ? <MyOrders customer={customer} setCustomer={setCustomer} call={call} />
          : slug ? <Store key={slug} slug={slug} customer={customer} setCustomer={setCustomer} call={call} />
          : <Search call={call} />}
        <p><a href="#/">Back to my shop tools</a></p>
      </main>
    </>
  )
}

type Call = <T>(path: string, body: unknown) => Promise<T>
type Auth = { customer: Customer | null; setCustomer: (c: Customer | null) => void; call: Call }

function Search({ call }: { call: Call }) {
  const [q, setQ] = useState('')
  const [stores, setStores] = useState<any[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let stale = false
    const t = setTimeout(() => call<any>('/api/stores', { q })
      .then(r => { if (!stale) { setStores(r.stores); setError('') } }).catch(e => { if (!stale) setError(e.message) }), 250)
    return () => { stale = true; clearTimeout(t) }
  }, [q, call])
  return (
    <section>
      <input placeholder="Search for a store" value={q} onChange={e => setQ(e.target.value)} />
      {error && <p className="warn">{error}</p>}
      {stores && !stores.length && <p>No store found.</p>}
      {stores?.map(s => <a className="card" key={s.slug} href={`#/store/${s.slug}`}>{s.name}<small>{s.about}</small></a>)}
    </section>
  )
}

function SignIn({ setCustomer, call }: Auth) {
  const [mode, setMode] = useState<'register' | 'login'>('login')
  const [error, setError] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    try { setCustomer(await call<Customer>(`/api/customer/${mode}`, Object.fromEntries(new FormData(e.currentTarget)))) }
    catch (err) { setError((err as Error).message) }
  }
  return (
    <form className="card" onSubmit={submit}>
      <h3>{mode === 'login' ? 'Sign in' : 'Create your account'}</h3>
      {mode === 'register' && <input name="name" placeholder="Your name" required />}
      <input name="phone" type="tel" placeholder="Phone number" required />
      <input name="password" type="password" minLength={8} placeholder="Password (8+ characters)" required />
      {error && <p className="warn">{error}</p>}
      <button className="primary">{mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <button type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>{mode === 'login' ? 'New here? Create account' : 'I have an account'}</button>
    </form>
  )
}

function Store({ slug, ...auth }: { slug: string } & Auth) {
  const [store, setStore] = useState<any>(null)
  const [cart, setCart] = useState<Record<string, number>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { auth.call<any>('/api/store', { slug }).then(setStore).catch(e => setError(e.message)) }, [slug, auth.call])
  if (!store) return <p>{error || 'Loading...'}</p>
  const items = store.products.filter((p: any) => cart[p.id] > 0)
  const total = items.reduce((s: number, p: any) => s + p.price * cart[p.id], 0)
  const change = (id: string, by: number) => setCart(c => ({ ...c, [id]: Math.max(0, (c[id] || 0) + by) }))

  async function order(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    try {
      await auth.call('/api/order/create', { slug, note: String(new FormData(e.currentTarget).get('note') || ''), items: items.map((p: any) => ({ id: p.id, qty: cart[p.id] })) })
      location.hash = '#/store-orders'
    } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return (
    <section>
      <h2>{store.name}</h2>
      <p>{store.about} {store.phone && <a href={`tel:${store.phone}`}>{store.phone}</a>}</p>
      {store.products.map((p: any) => (
        <div className="row item" key={p.id}>
          <span className="grow">{p.name}<small> {money(p.price)}</small></span>
          {p.available ? <>
            {cart[p.id] > 0 && <><button aria-label={`Less ${p.name}`} onClick={() => change(p.id, -1)}>-</button><span>{cart[p.id]}</span></>}
            <button aria-label={`More ${p.name}`} onClick={() => change(p.id, 1)}>+</button>
          </> : <small>Sold out</small>}
        </div>))}
      {error && <p className="warn">{error}</p>}
      {!!items.length && (auth.customer
        ? <form className="card" onSubmit={order}><h3>Total {money(total)}</h3><input name="note" maxLength={200} placeholder="Delivery or pickup note" /><button className="primary" disabled={busy}>Place order</button></form>
        : <><h3>Total {money(total)}</h3><SignIn {...auth} /></>)}
    </section>
  )
}

function MyOrders(auth: Auth) {
  const [orders, setOrders] = useState<any[] | null>(null)
  const [error, setError] = useState('')
  const { customer, call } = auth
  const refresh = useCallback(() => call<any>('/api/order/mine', {}).then(r => { setOrders(r.orders); setError('') }).catch(e => setError(e.message)), [call])
  useEffect(() => { if (customer) refresh() }, [customer, refresh])
  if (!customer) return <SignIn {...auth} />

  async function paid(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault()
    try { await call('/api/order/paid', { id, ...Object.fromEntries(new FormData(e.currentTarget)) }); await refresh() }
    catch (err) { setError((err as Error).message) }
  }
  return (
    <section>
      <div className="row"><span className="grow">{customer.name}</span><button onClick={() => { auth.setCustomer(null); setOrders(null) }}>Sign out</button></div>
      {error && <p className="warn">{error}</p>}
      {orders && !orders.length && <p>No orders yet.</p>}
      {orders?.map(o => (
        <div className="card" key={o.id}>
          <b>{o.store} · {money(o.total)}</b>
          {o.lines.map((l: any) => <small key={l.productId}>{l.qty} x {l.name}</small>)}
          <span>{{ pending: 'Waiting for your payment', claimed: 'Waiting for the store to confirm your payment', confirmed: 'Payment confirmed', cancelled: 'Cancelled' }[o.status as 'pending']}</span>
          {o.payment && <form className="card" onSubmit={e => paid(e, o.id)}>
            {o.payment.accountNumber && <p>Transfer to <b>{o.payment.accountNumber}</b>, {o.payment.bank}, {o.payment.accountName}. Use <b>{o.ref}</b> as the description.</p>}
            {o.payment.payLink && <a href={o.payment.payLink} target="_blank" rel="noopener noreferrer">Pay online at {new URL(o.payment.payLink).hostname}</a>}
            <small>Payment goes directly to the store. Check the name before you pay.</small>
            <select name="method"><option value="transfer">I paid by transfer</option><option value="card">I paid by card</option></select>
            <input name="paymentRef" maxLength={80} placeholder="Sender name or transaction reference" required />
            <button className="primary">I have paid</button>
          </form>}
        </div>))}
    </section>
  )
}
