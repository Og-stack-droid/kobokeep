import { createRoot } from 'react-dom/client'
import App from './App'
import './style.css'
createRoot(document.getElementById('root')!).render(<App />)
// Website only: the installed apps already ship their files.
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol.startsWith('http') && !(window as any).Capacitor)
  navigator.serviceWorker.register('./sw.js')
