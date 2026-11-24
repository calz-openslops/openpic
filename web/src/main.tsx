import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element not found');
}

try {
  const theme = localStorage.getItem('openpic-theme') === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
} catch {
  document.documentElement.dataset.theme = 'dark';
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
