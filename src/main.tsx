import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import AgeGate from './AgeGate.tsx'
const ReportPage = lazy(() => import('./Moderation').then(m => ({ default: m.ReportPage })))
const AdminPage = lazy(() => import('./Moderation').then(m => ({ default: m.AdminPage })))
const NoticePage = lazy(() => import('./Moderation').then(m => ({ default: m.NoticePage })))
const path = location.pathname.replace(/\/+$/, '')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<main>Loading…</main>}>{path === '/report' ? <ReportPage /> : path === '/admin' ? <AdminPage /> : path === '/notices' ? <NoticePage /> : <AgeGate />}</Suspense>
  </StrictMode>,
)
