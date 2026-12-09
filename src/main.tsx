import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initPwaLifecycle } from './lib/pwaStatus';
import './index.css';

initPwaLifecycle(import.meta.env.PROD);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
