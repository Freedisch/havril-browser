import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './tokens.css';
import './styles.css';
import { NewTabPalette } from './NewTabPalette';
import { PeekSidebar } from './PeekSidebar';

const views: Record<string, () => React.JSX.Element | null> = { '#new-tab': NewTabPalette, '#sidebar': PeekSidebar };
const View = views[location.hash] ?? App;

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><View /></React.StrictMode>);
