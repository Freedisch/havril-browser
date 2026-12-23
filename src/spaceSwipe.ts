import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { spaceSwipe, SWIPE_GAP } from '../electron/space-swipe';

/** Swiping sideways over the sidebar switches Spaces. `content` leans with the fingers until then. */
export function useSpaceSwipe(sidebar: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, spaceIds: string[], activeId: string) {
  const latest = useRef({ spaceIds, activeId });
  latest.current = { spaceIds, activeId };
  // The next Space's own slide takes over from here.
  useLayoutEffect(() => { if (content.current) content.current.style.transform = ''; }, [activeId]);
  useEffect(() => {
    const element = sidebar.current;
    if (!element) return;
    const swipe = spaceSwipe();
    let settle = 0;
    const lean = (offset: number) => { if (content.current) content.current.style.transform = offset ? `translateX(${-offset}px)` : ''; };
    const letGo = () => {
      const box = content.current;
      const from = box?.style.transform;
      if (!box || !from) return;
      box.style.transform = '';
      box.animate([{ transform: from }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      // With many Spaces, their marks scroll sideways themselves.
      const marks = (event.target as Element).closest('.spaces');
      if (marks && marks.scrollWidth > marks.clientWidth) return;
      const { sideways, offset, step } = swipe(event);
      if (!sideways) return;
      event.preventDefault();
      const { spaceIds, activeId } = latest.current;
      const next = spaceIds[spaceIds.indexOf(activeId) + (step ?? Math.sign(offset))];
      if (offset && !matchMedia('(prefers-reduced-motion: reduce)').matches) lean(offset * (next ? .4 : .15));
      if (step && next) void window.northstar.selectSpace(next);
      window.clearTimeout(settle);
      settle = window.setTimeout(letGo, SWIPE_GAP);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => { element.removeEventListener('wheel', onWheel); window.clearTimeout(settle); };
  }, []);
}
