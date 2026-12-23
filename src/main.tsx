import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './tokens.css';
import './styles.css';
import { NewTabPalette } from './NewTabPalette';

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{location.hash === '#new-tab' ? <NewTabPalette /> : <App />}</React.StrictMode>);
