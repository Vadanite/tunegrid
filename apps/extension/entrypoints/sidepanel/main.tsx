import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { PanelErrorBoundary, RESETTABLE_KEYS } from '../../src/PanelErrorBoundary';
import './style.css';

async function clearSaved() {
  const keys = [...RESETTABLE_KEYS];
  if (typeof chrome !== 'undefined' && chrome.storage?.local) await chrome.storage.local.remove(keys);
  else for (const k of keys) localStorage.removeItem(k);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PanelErrorBoundary clear={clearSaved}>
      <App />
    </PanelErrorBoundary>
  </React.StrictMode>,
);
