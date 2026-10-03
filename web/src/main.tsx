import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

// Dev-only handle for poking at the simulation from the browser console.
if (import.meta.env.DEV) {
  Promise.all([import('./store'), import('@react-three/fiber')]).then(([{ useSim }, { advance }]) => {
    Object.assign(window, { traycer: { useSim, renderFrame: () => advance(performance.now()) } })
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
