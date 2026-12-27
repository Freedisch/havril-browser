import assert from 'node:assert/strict';
import { test } from 'node:test';
import { devToolsShortcut } from './devtools';

function key(key: string, modifiers: Partial<Electron.Input> = {}): Electron.Input {
  return {
    type: 'keyDown', key, code: key, shift: false, alt: false, meta: false, control: false,
    isAutoRepeat: false, isComposing: false, location: 0, modifiers: [], ...modifiers
  };
}

test('DevTools accepts the Mac shortcuts, including Option dead keys and both picker shortcuts', () => {
  const commandOption = { meta: true, alt: true };
  assert.equal(devToolsShortcut(key('Dead', { ...commandOption, code: 'KeyI' }), 'darwin'), 'toggle');
  assert.equal(devToolsShortcut(key('j', commandOption), 'darwin'), 'console');
  assert.equal(devToolsShortcut(key('ç', { ...commandOption, code: 'KeyC' }), 'darwin'), 'inspect');
  assert.equal(devToolsShortcut(key('C', { meta: true, shift: true }), 'darwin'), 'inspect');
});

test('Ctrl+Shift shortcuts work on Windows and Linux', () => {
  for (const platform of ['win32', 'linux'] as const) {
    const ctrlShift = { control: true, shift: true };
    assert.equal(devToolsShortcut(key('I', ctrlShift), platform), 'toggle');
    assert.equal(devToolsShortcut(key('J', ctrlShift), platform), 'console');
    assert.equal(devToolsShortcut(key('C', ctrlShift), platform), 'inspect');
  }
});

test('only plain F12 toggles, and copy, other modifiers and key-up pass through', () => {
  assert.equal(devToolsShortcut(key('F12')), 'toggle');
  assert.equal(devToolsShortcut(key('F12', { type: 'keyUp' })), undefined);
  assert.equal(devToolsShortcut(key('F12', { shift: true })), undefined);
  assert.equal(devToolsShortcut(key('c', { meta: true }), 'darwin'), undefined);
  assert.equal(devToolsShortcut(key('c', { control: true }), 'win32'), undefined);
  assert.equal(devToolsShortcut(key('i', { control: true, alt: true }), 'linux'), undefined);
  assert.equal(devToolsShortcut(key('j', { shift: true, meta: true }), 'darwin'), undefined);
});
