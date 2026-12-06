import React, { useEffect, useRef, useState } from 'react';

interface VerticalAltitudeLeverProps {
  value: number; // 0 to 1
  uiRotated?: boolean;
  onChange: (value: number) => void;
}

/**
 * Multi-touch vertical altitude/throttle lever positioned along the right edge
 * directly above the horizontal rotation slider.
 */
export function VerticalAltitudeLever({
  value,
  uiRotated = false,
  onChange,
}: VerticalAltitudeLeverProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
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

  const updateFromClientPoint = (clientX: number, clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const localHeight = uiRotated ? rect.width : rect.height;
    const halfSpan = Math.max(1, localHeight * 0.5 - 14);
    const centerX = rect.left + rect.width * 0.5;
    const centerY = rect.top + rect.height * 0.5;
    // Under CSS rotate(+90deg), local +Y aligns with screen -X
    const dyLocal = uiRotated ? -(clientX - centerX) : clientY - centerY;
    const clampedDy = Math.max(-halfSpan, Math.min(halfSpan, dyLocal));
    const ratio = 0.5 - clampedDy / (2 * halfSpan);
    onChange(Number(Math.max(0, Math.min(1, ratio)).toFixed(3)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    setDragging(true);
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    pointerIdRef.current = null;
    setDragging(false);
  };

  const clampedValue = Math.max(0, Math.min(1, value));
  const percent = Math.round(clampedValue * 100);

  return (
    <div className="flex flex-col items-center pt-1.5 select-none">
      <div
        ref={trackRef}
        role="slider"
        aria-label="Altitude throttle lever"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        style={{ touchAction: 'none' }}
        className={`lego-brick-white relative flex h-32 w-12 items-center justify-center rounded-xl sm:h-36 ${
          dragging ? 'ring-2 ring-[#FFED00]' : ''
        }`}
      >
        {/* Two raised white LEGO studs at the top */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-[6px] inset-x-2 flex justify-between"
        >
          <span className="lego-stud-top-white h-[6px] w-[12px] rounded-t-[3px]" />
          <span className="lego-stud-top-white h-[6px] w-[12px] rounded-t-[3px]" />
        </div>

        {/* Recessed yellow altitude track */}
        <div
          aria-hidden="true"
          className="lego-recessed-yellow pointer-events-none relative h-[calc(100%-24px)] w-4 overflow-hidden rounded-full"
        />

        {/* Circular yellow LEGO stud knob */}
        <div
          style={{
            bottom: `calc(${clampedValue} * (100% - 40px) + 4px)`,
          }}
          className={`lego-stud-knob-yellow pointer-events-none absolute left-1/2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full ${
            dragging ? 'scale-[1.04]' : ''
          }`}
        >
          <div className="lego-stud-knob-yellow-cap h-5 w-5 rounded-full" />
        </div>
      </div>
    </div>
  );
}
