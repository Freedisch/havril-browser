import assert from 'node:assert/strict';
import test from 'node:test';
import { pointerHoldsSidebar } from './sidebar-peek';

const frame = { x: 100, y: 50, height: 800 };
const width = 292;
const at = (x: number, y: number) => ({ x: frame.x + x, y: frame.y + y });

test('the left edge opens the hidden sidebar, even when the pointer overshoots the window', () => {
  assert.equal(pointerHoldsSidebar(at(4, 400), frame, width, false), true);
  assert.equal(pointerHoldsSidebar(at(-20, 400), frame, width, false), true);
  assert.equal(pointerHoldsSidebar(at(40, 400), frame, width, false), false);
  assert.equal(pointerHoldsSidebar(at(-200, 400), frame, width, false), false);
});

test('the window controls and the space below the window do not open it', () => {
  assert.equal(pointerHoldsSidebar(at(4, 20), frame, width, false), false);
  assert.equal(pointerHoldsSidebar(at(4, 800), frame, width, false), false);
});

test('an open peek stays while the pointer is over the sidebar or the toolbar above it', () => {
  assert.equal(pointerHoldsSidebar(at(280, 400), frame, width, true), true);
  assert.equal(pointerHoldsSidebar(at(90, 20), frame, width, true), true);
  assert.equal(pointerHoldsSidebar(at(400, 400), frame, width, true), false);
});
