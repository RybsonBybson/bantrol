import { useEffect, useRef, useState } from "react";

/**
 * Pull-to-refresh for a scrollable screen. It only starts when the container is
 * already at the top and the finger moves down, so normal scrolling, the
 * touchpad and pinch-to-zoom are untouched.
 */
export function usePullToRefresh(onRefresh: () => Promise<void> | void) {
  const ref = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const callbackRef = useRef(onRefresh);
  callbackRef.current = onRefresh;
  const start = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const pullRef = useRef(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const reset = () => {
      start.current = null;
      pullRef.current = 0;
      setPull(0);
    };

    const onStart = (event: TouchEvent) => {
      if (refreshingRef.current || event.touches.length !== 1) return;
      if (element.scrollTop > 0) return;
      const touch = event.touches[0];
      start.current = { x: touch.clientX, y: touch.clientY, active: true };
    };

    const onMove = (event: TouchEvent) => {
      const state = start.current;
      if (!state?.active) return;
      if (event.touches.length !== 1) {
        reset();
        return;
      }
      const touch = event.touches[0];
      const dy = touch.clientY - state.y;
      const dx = Math.abs(touch.clientX - state.x);
      if (dy <= 0 || dx > dy || element.scrollTop > 0) {
        reset();
        return;
      }
      const distance = Math.min(130, dy * 0.7);
      pullRef.current = distance;
      setPull(distance);
      if (distance > 4) event.preventDefault();
    };

    const finish = () => {
      const state = start.current;
      if (!state?.active) return;
      const distance = pullRef.current;
      start.current = null;
      pullRef.current = 0;
      setPull(0);
      if (distance < 64 || refreshingRef.current) return;

      refreshingRef.current = true;
      setRefreshing(true);
      void Promise.resolve(callbackRef.current()).finally(() => {
        refreshingRef.current = false;
        setRefreshing(false);
      });
    };

    element.addEventListener("touchstart", onStart, { passive: true });
    element.addEventListener("touchmove", onMove, { passive: false });
    element.addEventListener("touchend", finish);
    element.addEventListener("touchcancel", reset);

    return () => {
      element.removeEventListener("touchstart", onStart);
      element.removeEventListener("touchmove", onMove);
      element.removeEventListener("touchend", finish);
      element.removeEventListener("touchcancel", reset);
    };
  }, []);

  return { ref, pull, refreshing };
}
