import assert from 'node:assert/strict';
import test from 'node:test';
import { spaceSwipe } from './space-swipe';

/** Plays wheel events 16 ms apart and returns the steps they cause. */
function play(swipe: ReturnType<typeof spaceSwipe>, start: number, deltas: Array<[number, number]>) {
  return deltas.map(([deltaX, deltaY], index) => swipe({ deltaX, deltaY, timeStamp: start + index * 16 }).step).filter(Boolean);
}
const push: Array<[number, number]> = [2, 8, 20, 35, 50, 60].map(x => [x, 1]);
const momentum: Array<[number, number]> = Array.from({ length: 50 }, (_, index) => [55 * .9 ** index, 0]);
const back = (deltas: Array<[number, number]>) => deltas.map(([x, y]): [number, number] => [-x, y]);

test('one swipe switches one space, however long its momentum lasts', () => {
  assert.deepEqual(play(spaceSwipe(), 0, [...push, ...momentum]), [1]);
  assert.deepEqual(play(spaceSwipe(), 0, back([...push, ...momentum])), [-1]);
});

test('a second swipe counts after a pause, or while momentum is fading', () => {
  const swipe = spaceSwipe();
  assert.deepEqual(play(swipe, 0, push), [1]);
  assert.deepEqual(play(swipe, 1000, push), [1]);
  assert.deepEqual(play(spaceSwipe(), 0, [...push, ...momentum.slice(0, 30), ...push]), [1, 1]);
  assert.deepEqual(play(spaceSwipe(), 0, [...push, ...momentum.slice(0, 30), ...back(push)]), [1, -1]);
});

test('scrolling the list and small sideways movements do not switch', () => {
  assert.deepEqual(play(spaceSwipe(), 0, [[1, 6], [10, 40], [40, 60], [60, 40]]), []);
  assert.deepEqual(play(spaceSwipe(), 0, [[3, 0], [12, 1], [15, 0], [8, 0]]), []);
});
