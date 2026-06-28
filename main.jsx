import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import EthioJobsConnect from './EthioJobsConnect.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <EthioJobsConnect />
  </StrictMode>,
)
