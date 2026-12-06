import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
} from 'lucide-react';
import { JoystickVector } from '../types/ar';

interface VirtualJoystickProps {
  disabled?: boolean;
  uiRotated?: boolean;
  onChange: (vector: JoystickVector) => void;
}

const MAX_RADIUS_PX = 34;

export function VirtualJoystick({
  disabled = false,
  uiRotated = false,
  onChange,
}: VirtualJoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knobPos, setKnobPos] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [active, setActive] = useState(false);

  // Prevent XRSession 'select' from firing when touching the joystick inside dom-overlay
  useEffect(() => {
    const el = baseRef.current;
    if (!el) return;
    const stopXRSelect = (e: Event) => {
      e.preventDefault();
    };
    el.addEventListener('beforexrselect', stopXRSelect);
    return () => {
      el.removeEventListener('beforexrselect', stopXRSelect);
    };
  }, []);

  const updateFromClientCoords = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const dxScreen = clientX - cx;
    const dyScreen = clientY - cy;

    // Under CSS rotate(+90deg), local (+x, +y) maps from screen (+dy, -dx)
    let dx = uiRotated ? dyScreen : dxScreen;
    let dy = uiRotated ? -dxScreen : dyScreen;
    const dist = Math.hypot(dx, dy);

    if (dist > MAX_RADIUS_PX) {
      const scale = MAX_RADIUS_PX / dist;
      dx *= scale;
      dy *= scale;
    }

    setKnobPos({ x: dx, y: dy });
    onChange({
      x: Number((dx / MAX_RADIUS_PX).toFixed(3)),
      y: Number((dy / MAX_RADIUS_PX).toFixed(3)),
    });
  };

  const resetStick = () => {
    pointerIdRef.current = null;
    setActive(false);
    setKnobPos({ x: 0, y: 0 });
    onChange({ x: 0, y: 0 });
  };

  useEffect(() => {
    if (disabled && pointerIdRef.current !== null) {
      resetStick();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    setActive(true);
    updateFromClientCoords(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateFromClientCoords(e.clientX, e.clientY);
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    resetStick();
  };

  return (
    <div className="flex flex-col items-center select-none">
      <div
        ref={baseRef}
        role="application"
        aria-label="Flight direction joystick"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onLostPointerCapture={handlePointerUpOrCancel}
        style={{ touchAction: 'none' }}
        className={`lego-brick-white relative flex h-[108px] w-[108px] items-center justify-center rounded-full transition-opacity sm:h-[116px] sm:w-[116px] ${
          disabled
            ? 'opacity-60'
            : active
              ? 'ring-2 ring-[#FFED00]'
              : ''
        }`}
      >
        {/* Four raised white circular LEGO studs */}
        <span
          aria-hidden="true"
          className="lego-stud-face-white pointer-events-none absolute top-[18%] left-[18%] h-4 w-4 rounded-full"
        />
        <span
          aria-hidden="true"
          className="lego-stud-face-white pointer-events-none absolute top-[18%] right-[18%] h-4 w-4 rounded-full"
        />
        <span
          aria-hidden="true"
          className="lego-stud-face-white pointer-events-none absolute bottom-[18%] left-[18%] h-4 w-4 rounded-full"
        />
        <span
          aria-hidden="true"
          className="lego-stud-face-white pointer-events-none absolute right-[18%] bottom-[18%] h-4 w-4 rounded-full"
        />

        {/* Bold black directional arrows */}
        <ChevronUp
          strokeWidth={3}
          className="pointer-events-none absolute top-1.5 h-4 w-4 text-[#111111]"
        />
        <ChevronDown
          strokeWidth={3}
          className="pointer-events-none absolute bottom-1.5 h-4 w-4 text-[#111111]"
        />
        <ChevronLeft
          strokeWidth={3}
          className="pointer-events-none absolute left-1.5 h-4 w-4 text-[#111111]"
        />
        <ChevronRight
          strokeWidth={3}
          className="pointer-events-none absolute right-1.5 h-4 w-4 text-[#111111]"
        />

        {/* Subtle recessed socket */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-14 w-14 rounded-full bg-black/[0.06] shadow-[inset_0_2px_4px_rgba(0,0,0,0.18)]"
        />

        {/* Large yellow circular LEGO stud knob */}
        <div
          style={{
            transform: `translate3d(${knobPos.x}px, ${knobPos.y}px, 0)`,
          }}
          className={`lego-stud-knob-yellow pointer-events-none flex h-12 w-12 items-center justify-center rounded-full ${
            active ? 'scale-[1.03]' : 'transition-transform duration-150 ease-out'
          }`}
        >
          <div className="lego-stud-knob-yellow-cap h-8 w-8 rounded-full" />
        </div>
      </div>
    </div>
  );
}
