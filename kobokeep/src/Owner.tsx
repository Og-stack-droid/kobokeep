import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Session, api } from './sync'
import { money } from './money'

export function Orders({ session, syncNow }: { session: Session; syncNow: () => Promise<void> }) {
  const [orders, setOrders] = useState<any[]>([])
  const [error, setError] = useState('')
  const load = useCallback(() => api<any>(session.server, '/api/shop/orders', {}, session.token)
    .then(r => { setOrders(r.orders); setError('') }).catch(e => setError(e.message)), [session.server, session.token])
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [load])

  async function act(id: string, action: 'confirm' | 'cancel') {
    if (!confirm(action === 'confirm' ? 'Have you checked that the money is in your account?' : 'Cancel this order?')) return
    try { await api(session.server, '/api/shop/order', { id, action }, session.token); await syncNow() }
    catch (e) { setError((e as Error).message) }
    await load()
  }
  return (
    <section>
      <h2>Online orders</h2>
      {error && <p className="warn">{error}</p>}
      {!orders.length && <p>No orders yet. Set up your store under Account.</p>}
      {orders.map(o => (
        <div className="card" key={o.id}>
          <b>{o.ref} · {o.customer} · {money(o.total)}</b>
          <span>{o.phone}</span>
          {o.lines.map((l: any) => <small key={l.productId}>{l.qty} x {l.name}</small>)}
          {o.note && <span>Note: {o.note}</span>}
          <span>Status: {o.status === 'claimed' ? `customer says paid (${o.paymentRef})` : o.status}</span>
          {(o.status === 'pending' || o.status === 'claimed') && <div className="row">
            <button className="primary" onClick={() => act(o.id, 'confirm')}>Confirm payment</button>
            <button onClick={() => act(o.id, 'cancel')}>Cancel</button>
          </div>}
        </div>))}
    </section>
  )
}

export function StoreSettings({ session }: { session: Session }) {
  const [store, setStore] = useState<any>()
  const [message, setMessage] = useState('')
  useEffect(() => {
    api<any>(session.server, '/api/shop/store', {}, session.token).then(r => setStore(r.store ?? {})).catch(e => setMessage(e.message))
  }, [session.server, session.token])
  if (!store) return <p>{message || 'Loading store settings...'}</p>
  const link = store.slug && store.published ? `${session.server.replace(/\/+$/, '')}/#/store/${store.slug}` : ''

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = Object.fromEntries(new FormData(form)) as Record<string, string>
    const next = { ...f, published: f.published === 'on' }
    try {
      await api(session.server, '/api/shop/store', { ...next, save: true }, session.token)
      setStore({ ...next, password: undefined, slug: f.slug.trim().toLowerCase() })
      ;(form.elements.namedItem('password') as HTMLInputElement).value = ''
      setMessage('Saved.')
    } catch (err) { setMessage((err as Error).message) }
  }
  const field = (name: string, label: string, max: number, required = false) =>
    <label>{label}<input name={name} maxLength={max} required={required} defaultValue={store[name]} /></label>
  return (
    <form className="card" onSubmit={save}>
      <h3>Online store</h3>
      {link && <><a href={link}>{link}</a><button type="button" onClick={() => navigator.share ? navigator.share({ url: link }).catch(() => {}) : navigator.clipboard.writeText(link)}>Share link</button></>}
      {field('slug', 'Link name (for example ada-stores)', 40, true)}
      {field('about', 'About your store', 300)}
      {field('phone', 'Contact phone', 30)}
      {field('bank', 'Bank', 60)}
      {field('accountName', 'Account name', 80)}
      {field('accountNumber', 'Account number', 30)}
      {field('payLink', 'Payment link (https://, optional)', 300)}
      <label className="row"><input type="checkbox" name="published" style={{ width: 'auto' }} defaultChecked={store.published} />Show my store to everyone</label>
      <label>Your password, to confirm<input name="password" type="password" required /></label>
      {message && <p>{message}</p>}
      <button className="primary">Save store</button>
    </form>
  )
}
