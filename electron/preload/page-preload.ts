import { ipcRenderer } from 'electron';

document.addEventListener('enterpictureinpicture', () => {
  ipcRenderer.send('browser:picture-in-picture-state', true);
}, true);

document.addEventListener('leavepictureinpicture', () => {
  ipcRenderer.send('browser:picture-in-picture-state', false);
}, true);

window.addEventListener('pagehide', () => {
  ipcRenderer.send('browser:picture-in-picture-state', false);
});

if (location.protocol === 'data:' && process.isMainFrame) {
  document.addEventListener('submit', event => {
    if (!(event.target instanceof HTMLFormElement) || event.target.id !== 'havril-start') return;
    const input = event.target.elements.namedItem('q');
    if (!(input instanceof HTMLInputElement)) return;
    event.preventDefault();
    ipcRenderer.send('browser:start-page-submit', input.value);
  });
}
