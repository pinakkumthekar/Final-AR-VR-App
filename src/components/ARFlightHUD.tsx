import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  QrCode,
  RefreshCw,
  Rocket,
  Undo2,
  X,
} from 'lucide-react';
import { AUTHORIZED_QR_CODE_VALUE } from '../config/qrConfig';
import {
  ARSessionPhase,
  FlightTelemetry,
  JoystickVector,
  OffscreenIndicatorState,
} from '../types/ar';
import { HorizontalRotationSlider } from './HorizontalRotationSlider';
import { LegoBrandMark } from './LegoBrandMark';
import { OffscreenSpaceshipArrow } from './OffscreenSpaceshipArrow';
import { VerticalAltitudeLever } from './VerticalAltitudeLever';
import { VirtualJoystick } from './VirtualJoystick';

interface ARFlightHUDProps {
  phase: ARSessionPhase;
  telemetry: FlightTelemetry;
  errorMessage: string | null;
  showLandscapeTip: boolean;
  onDismissLandscapeTip: () => void;
  subscribeOffscreenIndicator: (
    cb: (state: OffscreenIndicatorState) => void,
  ) => () => void;
  onSpawnAircraft: () => void;
  onResetGame: () => void;
  onJoystickChange: (vec: JoystickVector) => void;
  onThrottleChange: (val: number) => void;
  onTakeOff: () => void;
  onLand: () => void;
  onToggleEngines: () => void;
  onRotateRate: (rate: number) => void;
  onResetFlight: () => void;
  onFireLaser: () => void;
  onExitAR: () => void;
}

function readViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 844, height: 390 };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

export function ARFlightHUD({
  phase,
  telemetry,
  errorMessage,
  showLandscapeTip,
  onDismissLandscapeTip,
  subscribeOffscreenIndicator,
  onSpawnAircraft,
  onResetGame,
  onJoystickChange,
  onThrottleChange,
  onTakeOff,
  onLand,
  onToggleEngines,
  onRotateRate,
  onResetFlight,
  onFireLaser,
  onExitAR,
}: ARFlightHUDProps) {
  const [hudHidden, setHudHidden] = useState(false);
  const [viewport, setViewport] = useState(readViewportSize);

  const topBarRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const bottomDockRef = useRef<HTMLDivElement | null>(null);
  const qrPanelRef = useRef<HTMLDivElement | null>(null);

  // Track viewport size so portrait viewports render a 90deg landscape UI overlay without double-rotating when OS rotates
  useEffect(() => {
    const syncViewport = () => {
      setViewport(readViewportSize());
    };

    syncViewport();
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    window.visualViewport?.addEventListener('resize', syncViewport);
    const orientation = window.screen?.orientation;
    orientation?.addEventListener?.('change', syncViewport);

    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      window.visualViewport?.removeEventListener('resize', syncViewport);
      orientation?.removeEventListener?.('change', syncViewport);
    };
  }, []);

  const uiRotated = viewport.width < viewport.height;

  // Prevent WebXR 'select' event when user interacts with HUD elements
  useEffect(() => {
    const els = [
      topBarRef.current,
      tipRef.current,
      bottomDockRef.current,
      qrPanelRef.current,
    ].filter((el): el is HTMLDivElement => el !== null);

    const preventXRSelect = (e: Event) => {
      e.preventDefault();
    };

    for (const el of els) {
      el.addEventListener('beforexrselect', preventXRSelect);
    }
    return () => {
      for (const el of els) {
        el.removeEventListener('beforexrselect', preventXRSelect);
      }
    };
  }, [phase, hudHidden, showLandscapeTip, uiRotated]);

  useEffect(() => {
    if (phase !== 'spawned') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'KeyF') {
        e.preventDefault();
        onFireLaser();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, onFireLaser]);

  const distanceFromOrigin = Math.hypot(telemetry.offsetX, telemetry.offsetZ);
  const isAirborne = telemetry.phase !== 'landed';
  const isScanningPhase = phase === 'searching_qr' || phase === 'qr_detected';

  // Map physical device safe-area insets to the landscape HUD container's edges
  const padLeft = uiRotated
    ? 'max(14px, env(safe-area-inset-top))'
    : 'max(14px, env(safe-area-inset-left))';
  const padRight = uiRotated
    ? 'max(14px, env(safe-area-inset-bottom))'
    : 'max(14px, env(safe-area-inset-right))';
  const padTop = uiRotated
    ? 'max(14px, env(safe-area-inset-right))'
    : 'max(14px, env(safe-area-inset-top))';
  const padBottom = uiRotated
    ? 'max(12px, env(safe-area-inset-left))'
    : 'max(12px, env(safe-area-inset-bottom))';

  const containerStyle = uiRotated
    ? {
        position: 'fixed' as const,
        top: '50%',
        left: '50%',
        width: `${viewport.height}px`,
        height: `${viewport.width}px`,
        transform: 'translate(-50%, -50%) rotate(90deg)',
        transformOrigin: 'center center',
      }
    : undefined;

  return (
    <div
      style={containerStyle}
      className="relative flex h-full w-full flex-col justify-between select-none"
    >
      {phase === 'spawned' && (
        <OffscreenSpaceshipArrow
          subscribe={subscribeOffscreenIndicator}
          hudHidden={hudHidden}
          uiRotated={uiRotated}
        />
      )}

      {/* Floating LEGO Brick Header + Non-Blocking Landscape Recommendation Toast */}
      <div className="pointer-events-none relative flex flex-col gap-2">
        <div
          ref={topBarRef}
          style={{
            paddingLeft: padLeft,
            paddingRight: padRight,
            paddingTop: padTop,
          }}
          className="flex items-center justify-between gap-2"
        >
          {/* Elongated White LEGO Brick Header with 4 Raised Studs */}
          <div className="lego-brick-white pointer-events-auto relative mt-1 flex min-w-0 items-center gap-2.5 rounded-xl py-1.5 pr-3.5 pl-2.5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-[6px] right-4 left-4 flex justify-between gap-3"
            >
              <span className="lego-stud-top-white h-[6px] w-[14px] rounded-t-[3px]" />
              <span className="lego-stud-top-white h-[6px] w-[14px] rounded-t-[3px]" />
              <span className="lego-stud-top-white h-[6px] w-[14px] rounded-t-[3px]" />
              <span className="lego-stud-top-white h-[6px] w-[14px] rounded-t-[3px]" />
            </div>

            <LegoBrandMark size="sm" />
            <span className="font-display text-sm font-bold tracking-tight whitespace-nowrap text-[#111111] sm:text-base">
              BrickShip AR
            </span>

            {phase === 'spawned' ? (
              <div className="font-mono-tabular flex items-center gap-1.5 truncate border-l border-black/15 pl-2.5 text-[11px] font-semibold text-[#111111]/80">
                <span>ALT {telemetry.altitude.toFixed(2)}m</span>
                <span aria-hidden="true">&middot;</span>
                <span>DIST {distanceFromOrigin.toFixed(2)}m</span>
              </div>
            ) : phase === 'qr_detected' ? (
              <span className="truncate border-l border-black/15 pl-2.5 text-xs font-bold text-emerald-700">
                QR locked
                {telemetry.qrDistanceMeters !== null
                  ? ` · ${telemetry.qrDistanceMeters.toFixed(2)}m`
                  : ''}
              </span>
            ) : (
              <span className="truncate border-l border-black/15 pl-2.5 text-xs font-medium text-[#111111]/70">
                {phase === 'starting'
                  ? 'Starting camera...'
                  : 'Scanning for QR'}
              </span>
            )}
          </div>

          {/* Compact Utility LEGO Brick Buttons */}
          <div className="pointer-events-auto mt-1 flex shrink-0 items-center gap-2">
            {phase === 'spawned' && (
              <>
                <button
                  type="button"
                  onClick={onResetGame}
                  aria-label="Reset Game"
                  title="Reset Game"
                  className="lego-brick-red lego-pressable relative flex h-11 w-11 items-center justify-center rounded-xl text-white"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-[6px] inset-x-2 flex justify-between"
                  >
                    <span className="lego-stud-top-red h-[6px] w-[11px] rounded-t-[3px]" />
                    <span className="lego-stud-top-red h-[6px] w-[11px] rounded-t-[3px]" />
                  </div>
                  <RefreshCw className="h-4.5 w-4.5" strokeWidth={2.5} />
                </button>

                <button
                  type="button"
                  onClick={() => setHudHidden((prev) => !prev)}
                  aria-label={
                    hudHidden ? 'Show flight controls' : 'Hide flight controls'
                  }
                  title={
                    hudHidden ? 'Show flight controls' : 'Hide flight controls'
                  }
                  className="lego-brick-white lego-pressable relative flex h-11 w-11 items-center justify-center rounded-xl text-[#111111]"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-[6px] inset-x-2 flex justify-between"
                  >
                    <span className="lego-stud-top-white h-[6px] w-[11px] rounded-t-[3px]" />
                    <span className="lego-stud-top-white h-[6px] w-[11px] rounded-t-[3px]" />
                  </div>
                  {hudHidden ? (
                    <Eye className="h-4.5 w-4.5" strokeWidth={2.4} />
                  ) : (
                    <EyeOff className="h-4.5 w-4.5" strokeWidth={2.4} />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onExitAR}
              aria-label="Exit AR"
              title="Exit AR"
              className="lego-brick-white lego-pressable relative flex h-11 w-11 items-center justify-center rounded-xl text-[#111111]"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-[6px] inset-x-2 flex justify-between"
              >
                <span className="lego-stud-top-white h-[6px] w-[11px] rounded-t-[3px]" />
                <span className="lego-stud-top-white h-[6px] w-[11px] rounded-t-[3px]" />
              </div>
              <X className="h-4.5 w-4.5" strokeWidth={2.5} />
            </button>
          </div>
        </div>

        {/* Non-blocking temporary landscape recommendation (once per AR session, auto-dismisses after 5s) */}
        {showLandscapeTip && (
          <div
            ref={tipRef}
            role="status"
            aria-live="polite"
            style={{
              marginLeft: padLeft,
              marginRight: padRight,
            }}
            className="pointer-events-auto mx-auto flex max-w-md items-center gap-2.5 rounded-2xl border border-black/12 bg-white/84 py-2 pr-2 pl-3 text-[#111111] shadow-lg backdrop-blur-md"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FFED00] text-[#111111]"
              aria-hidden="true"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4.5 w-4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect
                  x="7"
                  y="4"
                  width="10"
                  height="16"
                  rx="2"
                  transform="rotate(-24 12 12)"
                />
                <path d="M18.5 7.5A7.5 7.5 0 0 1 20 12" />
                <polyline points="20 4.5 20.5 7.8 17.2 7.5" />
              </svg>
            </span>

            <div className="min-w-0 flex-1 text-left">
              <p className="font-display text-xs font-bold leading-tight text-[#111111]">
                Recommended: Landscape Mode
              </p>
              <p className="text-[11px] leading-snug font-medium text-[#111111]/75">
                Rotate your phone horizontally for the best flying experience.
              </p>
            </div>

            <button
              type="button"
              onClick={onDismissLandscapeTip}
              aria-label="Dismiss landscape recommendation"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#111111]/65 transition-colors hover:bg-black/8 hover:text-[#111111] active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Center QR Viewfinder & Non-Blocking Floating Alerts */}
      <div className="pointer-events-none flex flex-1 flex-col items-center justify-center gap-2.5 px-4">
        {isScanningPhase && (
          <div className="relative flex h-32 w-32 items-center justify-center sm:h-40 sm:w-40">
            <div
              className={`absolute inset-0 rounded-3xl border-2 transition-colors ${
                phase === 'qr_detected'
                  ? 'border-[#FFED00] bg-[#FFED00]/10 shadow-[0_0_0_4px_rgba(255,237,0,0.22)]'
                  : 'border-[#29DDF5]/85 bg-white/5'
              }`}
            />
            {phase === 'qr_detected' ? (
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FFED00] text-[#111111] shadow-md">
                <CheckCircle2 className="h-5 w-5" />
              </div>
            ) : (
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/75 text-[#111111] shadow-sm backdrop-blur-sm">
                <QrCode className="h-5 w-5" />
              </div>
            )}
          </div>
        )}

        {telemetry.trackingLost && (
          <div
            role="status"
            className="flex max-w-md items-center gap-2.5 rounded-2xl border border-amber-500/40 bg-white/82 px-3.5 py-2 text-xs font-semibold text-[#111111] shadow-lg backdrop-blur-md"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Tracking paused — point camera at a well-lit textured surface and
              move slowly.
            </span>
          </div>
        )}

        {telemetry.rejectedQrMessage && isScanningPhase && (
          <div
            role="status"
            className="flex max-w-md items-center gap-2.5 rounded-2xl border border-[#E3000B]/40 bg-white/85 px-3.5 py-2 text-xs font-semibold text-[#111111] shadow-lg backdrop-blur-md"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#E3000B]" />
            <span>{telemetry.rejectedQrMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex max-w-md items-center gap-2.5 rounded-2xl border border-[#E3000B]/40 bg-white/85 px-3.5 py-2 text-xs font-semibold text-[#111111] shadow-lg backdrop-blur-md"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#E3000B]" />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      {/* Bottom Area: Landscape QR Spawn Prompt OR Moulded LEGO Drone Controller */}
      <div
        style={{
          paddingBottom: padBottom,
        }}
        className="pointer-events-none"
      >
        {isScanningPhase && (
          <div
            ref={qrPanelRef}
            style={{
              marginLeft: padLeft,
              marginRight: padRight,
            }}
            className="lego-brick-white pointer-events-auto mx-auto flex max-w-xl items-center justify-between gap-3 rounded-2xl px-4 py-2.5"
          >
            {phase === 'searching_qr' ? (
              <div className="min-w-0 text-left">
                <p className="truncate text-xs font-bold text-[#111111] sm:text-sm">
                  Scan the QR code to activate the aircraft.
                </p>
                <p className="font-mono-tabular truncate text-[11px] font-medium text-[#111111]/65">
                  Authorized marker: {AUTHORIZED_QR_CODE_VALUE}
                </p>
              </div>
            ) : (
              <div className="flex min-w-0 items-center gap-2 text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <p className="truncate text-xs font-bold sm:text-sm">
                  QR verified — ready to spawn above marker
                </p>
              </div>
            )}

            <button
              type="button"
              disabled={phase !== 'qr_detected'}
              onClick={onSpawnAircraft}
              className={`flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-4 font-display text-xs font-bold whitespace-nowrap sm:text-sm ${
                phase === 'qr_detected'
                  ? 'lego-brick-red lego-pressable text-white'
                  : 'cursor-not-allowed border border-black/10 bg-[#E6E4DE] text-[#111111]/45'
              }`}
            >
              <Rocket className="h-4 w-4" />
              <span>Spawn Aircraft</span>
            </button>
          </div>
        )}

        {phase === 'spawned' && !hudHidden && (
          <div
            ref={bottomDockRef}
            style={{
              paddingLeft: padLeft,
              paddingRight: padRight,
            }}
            className="pointer-events-none flex w-full items-end justify-between gap-2 sm:gap-4"
          >
            {/* Bottom-Left: Circular White LEGO Movement Joystick */}
            <div className="pointer-events-auto shrink-0">
              <VirtualJoystick
                disabled={!telemetry.enginesOn || !isAirborne}
                uiRotated={uiRotated}
                onChange={onJoystickChange}
              />
            </div>

            {/* Bottom Center: LEGO Brick Action Buttons + Wide Red SHOOT Brick */}
            <div className="pointer-events-auto flex shrink-0 flex-col gap-2 pt-1.5">
              <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                {/* Take Off (Yellow LEGO Brick) */}
                <button
                  type="button"
                  onClick={onTakeOff}
                  disabled={
                    telemetry.phase === 'hovering' ||
                    telemetry.phase === 'taking_off'
                  }
                  className="lego-brick-yellow lego-pressable relative flex min-h-[48px] min-w-[54px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-bold text-[#111111] whitespace-nowrap disabled:opacity-90 sm:min-w-[64px] sm:text-[11px]"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-[6px] inset-x-2.5 flex justify-between"
                  >
                    <span className="lego-stud-top-yellow h-[6px] w-[12px] rounded-t-[3px]" />
                    <span className="lego-stud-top-yellow h-[6px] w-[12px] rounded-t-[3px]" />
                  </div>
                  <ArrowUpFromLine className="h-4 w-4" strokeWidth={2.4} />
                  <span>Take Off</span>
                </button>

                {/* Land (White LEGO Brick) */}
                <button
                  type="button"
                  onClick={onLand}
                  disabled={
                    telemetry.phase === 'landed' ||
                    telemetry.phase === 'landing'
                  }
                  className={`lego-brick-white lego-pressable relative flex min-h-[48px] min-w-[54px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-bold text-[#111111] whitespace-nowrap sm:min-w-[64px] sm:text-[11px] ${
                    telemetry.phase === 'landed' ? 'opacity-60' : ''
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-[6px] inset-x-2.5 flex justify-between"
                  >
                    <span className="lego-stud-top-white h-[6px] w-[12px] rounded-t-[3px]" />
                    <span className="lego-stud-top-white h-[6px] w-[12px] rounded-t-[3px]" />
                  </div>
                  <ArrowDownToLine className="h-4 w-4" strokeWidth={2.4} />
                  <span>Land</span>
                </button>

                {/* Engine Toggle (Yellow when active, White when inactive) */}
                <button
                  type="button"
                  onClick={onToggleEngines}
                  aria-pressed={telemetry.enginesOn}
                  className={`${
                    telemetry.enginesOn
                      ? 'lego-brick-yellow'
                      : 'lego-brick-white'
                  } lego-pressable relative flex min-h-[48px] min-w-[54px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-bold text-[#111111] whitespace-nowrap sm:min-w-[64px] sm:text-[11px]`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-[6px] inset-x-2.5 flex justify-between"
                  >
                    <span
                      className={`${
                        telemetry.enginesOn
                          ? 'lego-stud-top-yellow'
                          : 'lego-stud-top-white'
                      } h-[6px] w-[12px] rounded-t-[3px]`}
                    />
                    <span
                      className={`${
                        telemetry.enginesOn
                          ? 'lego-stud-top-yellow'
                          : 'lego-stud-top-white'
                      } h-[6px] w-[12px] rounded-t-[3px]`}
                    />
                  </div>
                  <Flame className="h-4 w-4" strokeWidth={2.4} />
                  <span>{telemetry.enginesOn ? 'Eng On' : 'Eng Off'}</span>
                </button>

                {/* Home (White LEGO Brick) */}
                <button
                  type="button"
                  onClick={onResetFlight}
                  aria-label="Return aircraft to QR spawn pad"
                  className="lego-brick-white lego-pressable relative flex min-h-[48px] min-w-[54px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-bold text-[#111111] whitespace-nowrap sm:min-w-[64px] sm:text-[11px]"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-[6px] inset-x-2.5 flex justify-between"
                  >
                    <span className="lego-stud-top-white h-[6px] w-[12px] rounded-t-[3px]" />
                    <span className="lego-stud-top-white h-[6px] w-[12px] rounded-t-[3px]" />
                  </div>
                  <Undo2 className="h-4 w-4" strokeWidth={2.4} />
                  <span>Home</span>
                </button>
              </div>

              {/* Wide Red LEGO Brick SHOOT Button with Flanked Circular Studs */}
              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  e.stopPropagation();
                  onFireLaser();
                }}
                onClick={(e) => {
                  if (e.detail === 0) {
                    onFireLaser();
                  }
                }}
                style={{ touchAction: 'manipulation' }}
                className="lego-brick-red lego-pressable relative flex min-h-[46px] w-full items-center justify-between gap-2 rounded-xl px-3.5 py-1.5 text-white"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none flex items-center gap-1.5"
                >
                  <span className="lego-stud-face-red h-3.5 w-3.5 rounded-full" />
                  <span className="lego-stud-face-red h-3.5 w-3.5 rounded-full" />
                </span>

                <span className="flex items-center gap-2 font-display text-sm font-bold tracking-wider uppercase text-white">
                  <Crosshair className="h-4.5 w-4.5 text-white" strokeWidth={2.4} />
                  <span>Shoot</span>
                </span>

                <span
                  aria-hidden="true"
                  className="pointer-events-none flex items-center gap-1.5"
                >
                  <span className="lego-stud-face-red h-3.5 w-3.5 rounded-full" />
                  <span className="lego-stud-face-red h-3.5 w-3.5 rounded-full" />
                </span>
              </button>
            </div>

            {/* Right Edge: Vertical Altitude LEGO Brick directly above Horizontal Rotation LEGO Brick */}
            <div className="pointer-events-none flex shrink-0 flex-col items-end gap-2.5">
              <div className="pointer-events-auto pr-1">
                <VerticalAltitudeLever
                  value={telemetry.throttle}
                  uiRotated={uiRotated}
                  onChange={onThrottleChange}
                />
              </div>
              <div className="pointer-events-auto">
                <HorizontalRotationSlider
                  uiRotated={uiRotated}
                  onChange={onRotateRate}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
