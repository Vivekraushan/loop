import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import AgeGate from './AgeGate.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AgeGate />
  </StrictMode>,
)
