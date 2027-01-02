import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { CLOUD } from './lib/config'
import { captureInvite } from './lib/family'

if (CLOUD) captureInvite()

// PWA registers with registerType:'autoUpdate', so a new service worker takes control
// while this page is open. The FIRST install also fires controllerchange, but the page is
// already current then, and reloading would throw the learner out of onboarding or a
// lesson. On a real update, wait until the app is in the background.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const reloadWhenHidden = () => document.hidden && window.location.reload()
    document.addEventListener('visibilitychange', reloadWhenHidden)
    reloadWhenHidden()
  }, { once: true })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
