import { useEffect, type RefObject } from 'react';

/**
 * Edge auto-scroll hook.
 * - Only active while a drag is active (dragstart to dragend/drop/Esc).
 * - 36px band near edges.
 * - 250ms dwell required before scrolling starts.
 * - Slow speed.
 * - Only scrolls the pane directly under the pointer.
 * - Stops immediately when pointer leaves pane, on drop, dragend, or Esc.
 */
export function useEdgeAutoScroll(scrollRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let isDragActive = false;
    let animFrame: number | null = null;
    let dwellTimeout: ReturnType<typeof setTimeout> | null = null;
    let activeDirection: 'up' | 'down' | null = null;

    const stopScroll = () => {
      if (animFrame !== null) {
        cancelAnimationFrame(animFrame);
        animFrame = null;
      }
      if (dwellTimeout !== null) {
        clearTimeout(dwellTimeout);
        dwellTimeout = null;
      }
      activeDirection = null;
    };

    const startScrolling = (dir: 'up' | 'down') => {
      if (animFrame !== null) cancelAnimationFrame(animFrame);
      const scrollStep = () => {
        if (!el || !isDragActive) {
          stopScroll();
          return;
        }
        const SPEED = 2.5; // slow speed
        if (dir === 'up') {
          el.scrollTop -= SPEED;
        } else {
          el.scrollTop += SPEED;
        }
        animFrame = requestAnimationFrame(scrollStep);
      };
      animFrame = requestAnimationFrame(scrollStep);
    };

    const handlePointerMove = (e: PointerEvent | MouseEvent) => {
      if (!isDragActive) {
        stopScroll();
        return;
      }

      const rect = el.getBoundingClientRect();
      // Check if pointer is inside this pane
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        stopScroll();
        return;
      }

      const BAND = 36; // 36px band
      const DWELL_MS = 250; // 250ms dwell

      const distTop = e.clientY - rect.top;
      const distBot = rect.bottom - e.clientY;

      if (distTop >= 0 && distTop <= BAND) {
        if (activeDirection !== 'up') {
          stopScroll();
          activeDirection = 'up';
          dwellTimeout = setTimeout(() => {
            startScrolling('up');
          }, DWELL_MS);
        }
      } else if (distBot >= 0 && distBot <= BAND) {
        if (activeDirection !== 'down') {
          stopScroll();
          activeDirection = 'down';
          dwellTimeout = setTimeout(() => {
            startScrolling('down');
          }, DWELL_MS);
        }
      } else {
        stopScroll();
      }
    };

    const onDragStart = () => {
      isDragActive = true;
    };

    const onDragEnd = () => {
      isDragActive = false;
      stopScroll();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        isDragActive = false;
        stopScroll();
      }
    };

    const onPointerLeavePane = () => {
      stopScroll();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('mousemove', handlePointerMove);
    window.addEventListener('dragstart', onDragStart);
    window.addEventListener('dragend', onDragEnd);
    window.addEventListener('drop', onDragEnd);
    window.addEventListener('mouseup', onDragEnd);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pack-drag-start', onDragStart);
    window.addEventListener('pack-drag-end', onDragEnd);

    el.addEventListener('pointerleave', onPointerLeavePane);
    el.addEventListener('mouseleave', onPointerLeavePane);

    return () => {
      stopScroll();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('dragend', onDragEnd);
      window.removeEventListener('drop', onDragEnd);
      window.removeEventListener('mouseup', onDragEnd);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pack-drag-start', onDragStart);
      window.removeEventListener('pack-drag-end', onDragEnd);
      el.removeEventListener('pointerleave', onPointerLeavePane);
      el.removeEventListener('mouseleave', onPointerLeavePane);
    };
  }, [scrollRef]);
}
