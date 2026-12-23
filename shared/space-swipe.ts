/** Wheel events closer together than this belong to one swipe, along with the momentum that follows it. */
export const SWIPE_GAP = 120;
const DISTANCE = 60;
/** Movement needed before a swipe counts as sideways or as scrolling. */
const DECIDE = 4;
const MOMENTUM_GRACE = 250;

interface Wheel { deltaX: number; deltaY: number; timeStamp: number }
interface Swipe {
  /** False while the fingers are scrolling the list instead. */
  sideways: boolean;
  /** How far the fingers have moved toward the next Space (positive) or the previous one, until they switch. */
  offset: number;
  /** Set once per swipe, when it has gone far enough: 1 for the next Space, -1 for the previous one. */
  step?: 1 | -1;
}

/**
 * Turns a trackpad's wheel events into at most one step per swipe. The browser does not say when fingers lift or when
 * momentum starts, so a pause ends a swipe, and so does a push that is clearly stronger than the fading momentum.
 */
export function spaceSwipe() {
  let last = -Infinity;
  let x = 0;
  let y = 0;
  let axis: 'x' | 'y' | undefined;
  let steppedAt: number | undefined;
  let direction = 0;
  let weakest = Infinity;

  return ({ deltaX, deltaY, timeStamp }: Wheel): Swipe => {
    const size = Math.abs(deltaX);
    const pushedAgain = steppedAt !== undefined && timeStamp - steppedAt > MOMENTUM_GRACE
      && (size > weakest * 2 + 8 || (size > DECIDE && Math.sign(deltaX) !== direction));
    if (timeStamp - last > SWIPE_GAP || pushedAgain) {
      x = y = 0;
      axis = steppedAt = undefined;
    }
    last = timeStamp;
    if (steppedAt !== undefined) {
      weakest = Math.min(weakest, size);
      return { sideways: true, offset: 0 };
    }
    x += deltaX;
    y += deltaY;
    if (!axis && Math.max(Math.abs(x), Math.abs(y)) >= DECIDE) axis = Math.abs(x) > Math.abs(y) ? 'x' : 'y';
    if (axis !== 'x') return { sideways: false, offset: 0 };
    if (Math.abs(x) < DISTANCE) return { sideways: true, offset: x };
    const step = x > 0 ? 1 : -1;
    steppedAt = timeStamp;
    direction = step;
    weakest = size;
    return { sideways: true, offset: x, step };
  };
}
