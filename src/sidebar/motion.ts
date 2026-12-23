/*
 * Sidebar motion, adapted from Melon (https://github.com/ybouane/melon), apps/shell-ui/src/sidebarMotion.ts.
 * Copyright 2026 The Melon Authors. Licensed under the Apache License, Version 2.0; see licenses/Melon-Apache-2.0.txt.
 *
 * Changed for Havril: one hook covers rows, the active block and Space switches; positions account for the zoomed
 * sidebar; the active block also travels between tiles and rows; removed rows are not kept on screen to fade out.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

interface Place { top: number; left: number; width: number; height: number; shift: number }

/** An animation's timing, read from tokens.css. */
function timing(name: string): KeyframeAnimationOptions {
  const css = getComputedStyle(document.documentElement);
  // The production build shortens "464ms" to ".464s", so read the unit.
  const [, amount = '200', unit = 'ms'] = /^\s*([\d.]+)(ms|s)/.exec(css.getPropertyValue(`--motion-${name}-duration`)) ?? [];
  return { duration: Number(amount) * (unit === 's' ? 1000 : 1), easing: css.getPropertyValue(`--motion-${name}-easing`).trim() || 'ease-out' };
}

/** Where an element belongs in its scroller, apart from `shift`, the distance an animation is currently moving it. */
function place(element: HTMLElement, box: HTMLElement): Place {
  const outer = box.getBoundingClientRect();
  const zoom = outer.width / box.offsetWidth || 1;
  const inner = element.getBoundingClientRect();
  const { transform } = getComputedStyle(element);
  const shift = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
  return { top: (inner.top - outer.top) / zoom + box.scrollTop - shift, left: (inner.left - outer.left) / zoom, width: inner.width / zoom, height: inner.height / zoom, shift };
}

/**
 * Rows marked `data-motion` glide to new places and fade in when they appear, the `.tab-block` behind the active tab
 * slides from the last one, and a Space's contents slide in from the side its mark is on.
 */
export function useSidebarMotion(box: RefObject<HTMLElement | null>, spaceId: string, spaceIndex: number, activeId?: string) {
  const last = useRef<{ spaceId: string; spaceIndex: number; activeId?: string; rows: Map<string, Place>; block?: Place }>(undefined);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const rows = new Map<string, Place>();
    const elements = new Map<string, HTMLElement>();
    for (const row of element.querySelectorAll<HTMLElement>('[data-motion]')) {
      if (!row.offsetHeight) continue;
      elements.set(row.dataset.motion!, row);
      rows.set(row.dataset.motion!, place(row, element));
    }
    const blockElement = element.querySelector<HTMLElement>('.tab-block');
    const block = blockElement?.offsetHeight ? place(blockElement, element) : undefined;
    const before = last.current;
    last.current = { spaceId, spaceIndex, activeId, rows, block };
    if (!before?.spaceId || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    if (before.spaceId !== spaceId) {
      const from = spaceIndex >= before.spaceIndex ? 28 : -28;
      element.animate([{ transform: `translateX(${from}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], timing('space'));
      return;
    }
    const list = timing('list');
    for (const [id, now] of rows) {
      const was = before.rows.get(id);
      const row = elements.get(id)!;
      if (!was) row.animate([{ opacity: 0 }, { opacity: 1 }], timing('quick'));
      // A glide already heading to this place is left to finish.
      else if (Math.abs(was.top - now.top) > .5) row.animate([{ transform: `translateY(${was.top + was.shift - now.top}px)` }, { transform: 'none' }], list);
    }
    if (block && blockElement && before.block && before.activeId !== activeId) {
      const was = before.block;
      blockElement.animate([
        { transform: `translate(${was.left - block.left}px, ${was.top - block.top}px)`, width: `${was.width}px`, height: `${was.height}px` },
        { transform: 'none', width: `${block.width}px`, height: `${block.height}px` }
      ], timing('block'));
    }
  });
}
