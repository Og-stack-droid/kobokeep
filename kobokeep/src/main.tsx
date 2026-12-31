import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import App from './App'
import Market from './Market'
import './style.css'
function Root() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const change = () => setHash(location.hash)
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  return hash.startsWith('#/store') ? <Market hash={hash} /> : <App />
}
createRoot(document.getElementById('root')!).render(<Root />)
// Website only: the installed apps already ship their files.
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol.startsWith('http') && !(window as any).Capacitor)
  navigator.serviceWorker.register('./sw.js')
