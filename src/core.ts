// All shop data is an append-only list of events. Devices exchange events and
// rebuild the same state, so two tills working offline never overwrite each other.
// Money is stored in whole kobo/cents.
export type Product = { id: string; name: string; barcode: string; price: number; cost: number; lowAt: number }
export type Line = { productId: string; name: string; qty: number; price: number; cost: number }
export type Method = 'cash' | 'transfer' | 'card' | 'credit'
export type Sale = { id: string; ts: number; actor: string; lines: Line[]; total: number; paid: number; method: Method; customer: string; voided: boolean }
export type EventBody =
  | { type: 'product.save'; data: Product }
  | { type: 'stock.move'; data: { productId: string; delta: number; reason: string } }
  | { type: 'sale.create'; data: { id: string; lines: Line[]; paid: number; method: Method; customer: string } }
  | { type: 'sale.void'; data: { saleId: string } }
  | { type: 'debt.pay'; data: { customer: string; amount: number } }
export type ShopEvent = EventBody & { id: string; ts: number; actor: string }

export type State = {
  products: Map<string, Product & { stock: number }>
  sales: Sale[]
  debts: { customer: string; owed: number }[]
}

export const customerKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()
export const lineTotal = (lines: Line[]) => lines.reduce((sum, l) => sum + Math.round(l.price * l.qty), 0)

export function reduce(events: ShopEvent[]): State {
  const ordered = [...events].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
  const products = new Map<string, Product>()
  const stock = new Map<string, number>()
  const sales = new Map<string, Sale>()
  const debts = new Map<string, { customer: string; owed: number }>()
  const voided = new Set<string>()
  const move = (id: string, delta: number) => stock.set(id, (stock.get(id) ?? 0) + delta)
  const owe = (customer: string, amount: number) => {
    const key = customerKey(customer)
    const row = debts.get(key) ?? { customer: customer.trim(), owed: 0 }
    row.owed += amount
    debts.set(key, row)
  }
  for (const e of ordered) if (e.type === 'sale.void') voided.add(e.data.saleId)
  for (const e of ordered) {
    if (e.type === 'product.save') products.set(e.data.id, e.data)
    else if (e.type === 'stock.move') move(e.data.productId, e.data.delta)
    else if (e.type === 'debt.pay') owe(e.data.customer, -e.data.amount)
    else if (e.type === 'sale.create') {
      const total = lineTotal(e.data.lines)
      const isVoid = voided.has(e.data.id)
      sales.set(e.data.id, { ...e.data, ts: e.ts, actor: e.actor, total, voided: isVoid })
      if (isVoid) continue
      for (const l of e.data.lines) move(l.productId, -l.qty)
      if (e.data.customer && total > e.data.paid) owe(e.data.customer, total - e.data.paid)
    }
  }
  return {
    products: new Map([...products].map(([id, p]) => [id, { ...p, stock: stock.get(id) ?? 0 }])),
    sales: [...sales.values()].reverse(),
    debts: [...debts.values()].filter(d => d.owed !== 0).sort((a, b) => b.owed - a.owed),
  }
}

export function report(state: State, since: number) {
  const sales = state.sales.filter(s => !s.voided && s.ts >= since)
  const top = new Map<string, { name: string; qty: number; value: number }>()
  let revenue = 0, profit = 0, credit = 0
  for (const s of sales) {
    revenue += s.total
    credit += Math.max(0, s.total - s.paid)
    for (const l of s.lines) {
      profit += Math.round((l.price - l.cost) * l.qty)
      const row = top.get(l.productId) ?? { name: l.name, qty: 0, value: 0 }
      row.qty += l.qty
      row.value += Math.round(l.price * l.qty)
      top.set(l.productId, row)
    }
  }
  return { count: sales.length, revenue, profit, credit, top: [...top.values()].sort((a, b) => b.value - a.value).slice(0, 5) }
}
