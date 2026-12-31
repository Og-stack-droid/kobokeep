import { useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'

export default function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let done = false
    let controls: { stop: () => void } | undefined
    new BrowserMultiFormatReader()
      .decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current!, result => {
        if (result && !done) { done = true; onCode(result.getText()) }
      })
      .then(c => { if (done) c.stop(); else controls = c })
      .catch(() => setError('Camera not available. Allow camera access, or type the barcode.'))
    return () => { done = true; controls?.stop() }
  }, [])
  return (
    <div className="modal">
      <div className="sheet">
        <h2>Scan barcode</h2>
        {error ? <p className="warn">{error}</p> : <video ref={video} muted playsInline />}
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
