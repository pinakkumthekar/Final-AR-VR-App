import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, RotateCw } from 'lucide-react';
import { applyAxisDeadzone } from '../input/flightInput';

interface HorizontalRotationSliderProps {
  disabled?: boolean;
  uiRotated?: boolean;
  onChange: (yawRate: number) => void;
}

const MAX_TRAVEL_PX = 42;

/**
 * Spring-loaded horizontal rotation slider.
 * Dragging left rotates anticlockwise (+yaw), dragging right rotates clockwise (-yaw),
 * and releasing springs back to center while maintaining the current heading.
 */
export function HorizontalRotationSlider({
  disabled = false,
  uiRotated = false,
  onChange,
}: HorizontalRotationSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [offsetPx, setOffsetPx] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const stopXRSelect = (e: Event) => {
      e.preventDefault();
    };
    el.addEventListener('beforexrselect', stopXRSelect);
    return () => {
      el.removeEventListener('beforexrselect', stopXRSelect);
    };
  }, []);

  const resetSlider = () => {
    pointerIdRef.current = null;
    setDragging(false);
    setOffsetPx(0);
    onChange(0);
  };

  useEffect(() => {
    if (disabled && pointerIdRef.current !== null) {
      resetSlider();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const updateFromClientPoint = (clientX: number, clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const localWidth = uiRotated ? rect.height : rect.width;
    const maxTravel = Math.max(24, Math.min(MAX_TRAVEL_PX, localWidth * 0.5 - 22));

    const centerX = rect.left + rect.width * 0.5;
    const centerY = rect.top + rect.height * 0.5;
    // Under CSS rotate(+90deg), local +X aligns with screen +Y
    const rawDelta = uiRotated ? clientY - centerY : clientX - centerX;
    const dx = Math.max(-maxTravel, Math.min(maxTravel, rawDelta));
    const normalized = dx / maxTravel; // -1 (left) to +1 (right)

    setOffsetPx(dx);
    // Dragging left (-1) => anticlockwise (+yawRate); right (+1) => clockwise (-yawRate)
    const yawRate = applyAxisDeadzone(-normalized, 0.05);
    onChange(Number(yawRate.toFixed(3)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    setDragging(true);
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    resetSlider();
  };

  const activeDirection = offsetPx < -3 ? 'left' : offsetPx > 3 ? 'right' : 'center';

  return (
    <div className="flex flex-col items-center select-none">
      <div
        ref={trackRef}
        role="slider"
        aria-label="Spaceship horizontal rotation slider"
        aria-valuemin={-1}
        aria-valuemax={1}
        aria-valuenow={Number((offsetPx / MAX_TRAVEL_PX).toFixed(2))}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        style={{ touchAction: 'none' }}
        className={`lego-brick-white relative flex h-12 w-44 items-center justify-center rounded-xl sm:w-48 ${
          disabled ? 'opacity-60' : dragging ? 'ring-2 ring-[#FFED00]' : ''
        }`}
      >
        {/* Left / Right rotation cues */}
        <RotateCcw
          strokeWidth={2.5}
          className={`pointer-events-none absolute left-3 h-4 w-4 transition-colors ${
            activeDirection === 'left' ? 'text-[#111111]' : 'text-[#111111]/85'
          }`}
        />
        <RotateCw
          strokeWidth={2.5}
          className={`pointer-events-none absolute right-3 h-4 w-4 transition-colors ${
            activeDirection === 'right' ? 'text-[#111111]' : 'text-[#111111]/85'
          }`}
        />

        {/* Recessed horizontal track */}
        <div
          aria-hidden="true"
          className="lego-recessed-slot pointer-events-none h-4.5 w-26 rounded-full sm:w-28"
        />

        {/* Spring-loaded yellow circular LEGO stud handle */}
        <div
          style={{
            transform: `translate3d(${offsetPx}px, 0, 0)`,
          }}
          className={`lego-stud-knob-yellow pointer-events-none absolute flex h-9 w-9 items-center justify-center rounded-full ${
            dragging
              ? 'scale-[1.03] transition-none'
              : 'transition-transform duration-150 ease-out'
          }`}
        >
          <div className="lego-stud-knob-yellow-cap h-6 w-6 rounded-full" />
        </div>
      </div>
    </div>
  );
}
