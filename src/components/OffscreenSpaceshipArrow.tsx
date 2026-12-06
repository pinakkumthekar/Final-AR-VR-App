import { useEffect, useRef } from 'react';
import { OffscreenIndicatorState } from '../types/ar';

interface OffscreenSpaceshipArrowProps {
  subscribe: (cb: (state: OffscreenIndicatorState) => void) => () => void;
  hudHidden: boolean;
  uiRotated?: boolean;
}

/**
 * Among Us-inspired screen-space directional arrow that points toward the
 * spaceship whenever it flies outside the AR camera's field of view.
 */
export function OffscreenSpaceshipArrow({
  subscribe,
  hudHidden,
  uiRotated = false,
}: OffscreenSpaceshipArrowProps) {
  const arrowRef = useRef<HTMLDivElement | null>(null);
  const hudHiddenRef = useRef(hudHidden);
  const uiRotatedRef = useRef(uiRotated);
  const latestStateRef = useRef<OffscreenIndicatorState>({
    visible: false,
    dirX: 1,
    dirY: 0,
  });

  hudHiddenRef.current = hudHidden;
  uiRotatedRef.current = uiRotated;

  const applyTransformRef = useRef<(state: OffscreenIndicatorState) => void>(() => {});

  useEffect(() => {
    const applyTransform = (state: OffscreenIndicatorState) => {
      const el = arrowRef.current;
      if (!el) return;

      if (!state.visible) {
        el.style.opacity = '0';
        return;
      }

      const rotated = uiRotatedRef.current;
      const w = rotated ? window.innerHeight : window.innerWidth;
      const h = rotated ? window.innerWidth : window.innerHeight;
      const cx = w * 0.5;
      const cy = h * 0.5;

      // Always in landscape container coordinates when rotated or native landscape
      const padLeft = 34;
      const padRight = hudHiddenRef.current ? 34 : 88;
      const topPad = 74;
      const bottomPad = hudHiddenRef.current ? 40 : 142;

      const minX = padLeft;
      const maxX = Math.max(minX + 1, w - padRight);
      const minY = topPad;
      const maxY = Math.max(minY + 1, h - bottomPad);

      // Under CSS rotate(+90deg), physical screen (dirX, dirY) maps to local (+dirY, -dirX)
      const dx = rotated ? state.dirY : state.dirX;
      const dy = rotated ? -state.dirX : state.dirY;

      let tx = Infinity;
      if (dx > 1e-4) tx = (maxX - cx) / dx;
      else if (dx < -1e-4) tx = (minX - cx) / dx;

      let ty = Infinity;
      if (dy > 1e-4) ty = (maxY - cy) / dy;
      else if (dy < -1e-4) ty = (minY - cy) / dy;

      const t = Math.min(tx, ty);
      const px = Math.min(maxX, Math.max(minX, cx + dx * (Number.isFinite(t) ? t : 0)));
      const py = Math.min(maxY, Math.max(minY, cy + dy * (Number.isFinite(t) ? t : 0)));
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

      el.style.opacity = '1';
      el.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -50%) rotate(${angleDeg}deg)`;
    };

    applyTransformRef.current = applyTransform;

    const unsubscribe = subscribe((next) => {
      latestStateRef.current = next;
      applyTransform(next);
    });

    const onResize = () => {
      applyTransform(latestStateRef.current);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);

    return () => {
      unsubscribe();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [subscribe]);

  useEffect(() => {
    applyTransformRef.current(latestStateRef.current);
  }, [hudHidden, uiRotated]);

  return (
    <div
      ref={arrowRef}
      aria-hidden="true"
      style={{
        opacity: 0,
        transform: 'translate3d(-100px, -100px, 0)',
        filter: 'drop-shadow(0 3px 8px rgba(0, 0, 0, 0.38))',
      }}
      className="pointer-events-none fixed top-0 left-0 z-30 h-11 w-11 transition-opacity duration-150 will-change-transform"
    >
      {/* Bright LEGO yellow directional arrow with dark outline (base points right / +X) */}
      <svg
        viewBox="0 0 44 44"
        className="h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M7 14.5H21.5V7.5C21.5 6.3 22.9 5.6 23.9 6.4L38.2 19.8C39.3 20.8 39.3 22.6 38.2 23.6L23.9 37C22.9 37.8 21.5 37.1 21.5 35.9V28.9H7C5.6 28.9 4.5 27.8 4.5 26.4V17C4.5 15.6 5.6 14.5 7 14.5Z"
          fill="#FFED00"
          stroke="#111111"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
