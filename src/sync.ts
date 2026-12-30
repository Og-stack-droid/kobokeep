import { allEvents, putEvents, deleteEvents } from './db'
export type Session = { server: string; token: string; shopCode: string; shopName: string; name: string; role: 'owner' | 'staff'; cursor: number }

export const loadSession = (): Session | null => JSON.parse(localStorage.getItem('session') || 'null')
export const saveSession = (s: Session | null) =>
  s ? localStorage.setItem('session', JSON.stringify(s)) : localStorage.removeItem('session')

export async function api<T>(server: string, path: string, body: unknown, token?: string): Promise<T> {
  const res = await fetch(server.replace(/\/+$/, '') + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`)
  return data as T
}

export async function sync(session: Session): Promise<{ session: Session; rejected: number }> {
  let current = session, rejected = 0, more = true
  while (more) {
    const outbox = (await allEvents()).filter(e => !e.synced).slice(0, 200)
    const res = await api<any>(current.server, '/api/sync',
      { since: current.cursor, events: outbox.map(({ synced, ...e }) => e) }, current.token)
    const bad = new Set<string>(res.rejected)
    rejected += bad.size
    await deleteEvents([...bad])
    await putEvents([...outbox.filter(e => !bad.has(e.id)), ...res.events].map(e => ({ ...e, synced: 1 as const })))
    current = { ...current, cursor: res.cursor }
    saveSession(current)
    more = res.more || outbox.length === 200
  }
  return { session: current, rejected }
}
