import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Icon, type IconName } from './icons';

export type MenuItem = { icon: IconName; label: string; danger?: boolean; run(): void } | 'separator';
interface Anchor { x: number; y: number }

/** Opens at the pointer, or under the button that was pressed. */
export function useContextMenu() {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  // A press outside an open menu closes it before the click arrives, so remember whether this press did that.
  const wasOpen = useRef(false);
  return {
    anchor,
    close: () => setAnchor(null),
    onContextMenu: (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); setAnchor({ x: event.clientX, y: event.clientY }); },
    button: {
      onPointerDown: () => { wasOpen.current = Boolean(anchor); },
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        setAnchor(wasOpen.current ? null : { x: box.left, y: box.bottom + 4 });
        wasOpen.current = false;
      }
    }
  };
}

/** A popover sits in the top layer, so the sidebar's scroll area cannot clip it. */
export function ContextMenu({ anchor, items, label, onClose }: { anchor: Anchor; items: MenuItem[]; label: string; onClose(): void }) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = menu.current!;
    if (!element.matches(':popover-open')) element.showPopover();
    const box = element.getBoundingClientRect();
    // The sidebar is zoomed; positions inside it are in its own units.
    const zoom = box.width / element.offsetWidth || 1;
    element.style.left = `${Math.max(8, Math.min(anchor.x, innerWidth - box.width - 8)) / zoom}px`;
    element.style.top = `${Math.max(8, Math.min(anchor.y, innerHeight - box.height - 8)) / zoom}px`;
    element.querySelector('button')?.focus({ preventScroll: true });
  }, [anchor]);
  useLayoutEffect(() => {
    // Clicking a web page does not reach this document.
    addEventListener('blur', onClose);
    return () => removeEventListener('blur', onClose);
  });
  const move = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const buttons = [...menu.current!.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
  };
  return <div ref={menu} popover="auto" className="context-menu" role="menu" aria-label={label} onKeyDown={move}
    onClick={event => event.stopPropagation()} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
    onToggle={event => { if (event.newState === 'closed') onClose(); }}>
    {items.map((item, index) => item === 'separator' ? <hr key={index} />
      : <button key={item.label} role="menuitem" className={item.danger ? 'danger' : ''} onClick={() => { onClose(); item.run(); }}><Icon name={item.icon} />{item.label}</button>)}
  </div>;
}
