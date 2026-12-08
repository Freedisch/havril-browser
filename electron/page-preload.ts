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
