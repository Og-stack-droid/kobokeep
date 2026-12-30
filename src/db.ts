import type { ShopEvent } from './core'
export type Stored = ShopEvent & { synced: 0 | 1 }

let opening: Promise<IDBDatabase> | null = null
const open = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('kobokeep', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('events', { keyPath: 'id' })
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('events', mode)
    const req = work(tx.objectStore('events'))
    tx.oncomplete = () => resolve((req ? req.result : undefined) as T)
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}

export const allEvents = () => run<Stored[]>('readonly', s => s.getAll())
export const putEvents = (events: Stored[]) => run<void>('readwrite', s => { events.forEach(e => s.put(e)) })
export const deleteEvents = (ids: string[]) => run<void>('readwrite', s => { ids.forEach(i => s.delete(i)) })
export const clearEvents = () => run<void>('readwrite', s => { s.clear() })
