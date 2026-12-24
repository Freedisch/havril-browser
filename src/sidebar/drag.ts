import { useState, type DragEvent } from 'react';

const TAB_DRAG_TYPE = 'application/x-northstar-tab';

export function beginTabDrag(event: DragEvent, tabId: string) {
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData(TAB_DRAG_TYPE, tabId);
  event.dataTransfer.setData('text/plain', tabId);
}

export function draggedTab(event: DragEvent) {
  return event.dataTransfer.getData(TAB_DRAG_TYPE) || event.dataTransfer.getData('text/plain');
}

/** Marks an element while a tab is dragged over it, so CSS can show where the tab will land. */
export function useDropMark() {
  const [over, setOver] = useState(false);
  return {
    'data-drop': over || undefined,
    onDragOver: (event: DragEvent) => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; setOver(true); },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); },
    onDropCapture: () => setOver(false)
  };
}
