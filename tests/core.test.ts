import { expect, test } from 'vitest'
import { ShopEvent, reduce, report } from '../src/core'

const line = { productId: 'p', name: 'Rice', qty: 2, price: 1000, cost: 700 }
const events: ShopEvent[] = [
  { id: '1', ts: 1, actor: 'a', type: 'product.save', data: { id: 'p', name: 'Rice', barcode: '', price: 1000, cost: 700, lowAt: 1 } },
  { id: '2', ts: 2, actor: 'a', type: 'stock.move', data: { productId: 'p', delta: 10, reason: '' } },
  { id: '3', ts: 3, actor: 'a', type: 'sale.create', data: { id: 's1', lines: [line], paid: 500, method: 'credit', customer: 'Bola' } },
  { id: '4', ts: 4, actor: 'b', type: 'sale.create', data: { id: 's2', lines: [line], paid: 2000, method: 'cash', customer: '' } },
  { id: '5', ts: 5, actor: 'a', type: 'debt.pay', data: { customer: ' bola ', amount: 400 } },
]

test('stock, debt and profit come out the same in any arrival order', () => {
  for (const list of [events, [...events].reverse()]) {
    const s = reduce(list)
    expect(s.products.get('p')!.stock).toBe(6)
    expect(s.debts).toEqual([{ customer: 'Bola', owed: 1100 }])
    expect(report(s, 0)).toMatchObject({ count: 2, revenue: 4000, profit: 1200, credit: 1500 })
  }
})

test('voiding restores stock', () => {
  const s = reduce([...events, { id: '6', ts: 6, actor: 'a', type: 'sale.void', data: { saleId: 's2' } }])
  expect(s.products.get('p')!.stock).toBe(8)
  expect(report(s, 0).count).toBe(1)
})
