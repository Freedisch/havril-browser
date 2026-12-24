import assert from 'node:assert/strict';
import test from 'node:test';
import { sidewaysSwipe } from './swipe';

/** Plays wheel events 16 ms apart and returns the steps they cause. */
function play(swipe: ReturnType<typeof sidewaysSwipe>, start: number, deltas: Array<[number, number]>) {
  return deltas.map(([deltaX, deltaY], index) => swipe({ deltaX, deltaY, timeStamp: start + index * 16 }).step).filter(Boolean);
}
const push: Array<[number, number]> = [2, 8, 20, 35, 50, 60].map(x => [x, 1]);
const momentum: Array<[number, number]> = Array.from({ length: 50 }, (_, index) => [55 * .9 ** index, 0]);
const back = (deltas: Array<[number, number]>) => deltas.map(([x, y]): [number, number] => [-x, y]);

test('one swipe switches one space, however long its momentum lasts', () => {
  assert.deepEqual(play(sidewaysSwipe(), 0, [...push, ...momentum]), [1]);
  assert.deepEqual(play(sidewaysSwipe(), 0, back([...push, ...momentum])), [-1]);
});

test('a second swipe counts after a pause, or while momentum is fading', () => {
  const swipe = sidewaysSwipe();
  assert.deepEqual(play(swipe, 0, push), [1]);
  assert.deepEqual(play(swipe, 1000, push), [1]);
  // Gently, too.
  assert.deepEqual(play(swipe, 1300, Array.from({ length: 12 }, () => [7, 0])), [1]);
  assert.deepEqual(play(sidewaysSwipe(), 0, [...push, ...momentum.slice(0, 30), ...push]), [1, 1]);
  assert.deepEqual(play(sidewaysSwipe(), 0, [...push, ...momentum.slice(0, 30), ...back(push)]), [1, -1]);
});

test('a busy page that gets movements late and merged does not see a second swipe', () => {
  const events = [...push, ...momentum].map(([deltaX, deltaY], index) => ({ deltaX, deltaY, timeStamp: index * 16 }));
  for (const merged of [3, 6, 10, 15]) {
    for (let from = 1; from < 40; from += 1) {
      const late = events.slice(from, from + merged);
      const one = { deltaX: late.reduce((sum, { deltaX }) => sum + deltaX, 0), deltaY: 0, timeStamp: late.at(-1)!.timeStamp };
      const swipe = sidewaysSwipe();
      const steps = [...events.slice(0, from), one, ...events.slice(from + merged)].map((event) => swipe(event).step).filter(Boolean);
      assert.deepEqual(steps, [1], `${merged} merged from ${from}`);
    }
  }
});

test('scrolling the list and small sideways movements do not switch', () => {
  assert.deepEqual(play(sidewaysSwipe(), 0, [[1, 6], [10, 40], [40, 60], [60, 40]]), []);
  assert.deepEqual(play(sidewaysSwipe(), 0, [[3, 0], [12, 1], [15, 0], [8, 0]]), []);
});

test('momentum that resumes on the page a swipe opened is still the same swipe', () => {
  const swipe = sidewaysSwipe({ distance: 120, rest: 800 });
  assert.deepEqual(play(swipe, 0, back([...push, ...momentum.slice(0, 5)])), [-1]);
  assert.deepEqual(play(swipe, 800, back(momentum.slice(5))), []);
  // Fingers start slowly, so a new swipe is clear even right after.
  assert.deepEqual(play(swipe, 1600, back(push)), [-1]);
  assert.deepEqual(play(swipe, 5000, back(push)), [-1]);
});
