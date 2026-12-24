import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './shell/App';
import './styles/tokens.css';
import './styles/styles.css';
import { NewTabPalette } from './palette/NewTabPalette';
import { LinkPreview } from './preview/LinkPreview';
import { PeekSidebar } from './sidebar/PeekSidebar';

function Popup() { return <><NewTabPalette /><LinkPreview /></>; }

const views: Record<string, () => React.JSX.Element | null> = { '#new-tab': Popup, '#sidebar': PeekSidebar };
const View = views[location.hash] ?? App;

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><View /></React.StrictMode>);
