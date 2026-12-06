import { useCallback, useEffect, useRef, useState } from 'react';
import { WebXRSpaceshipController } from './ar/WebXRSpaceshipController';
import { checkWebXRSupport } from './ar/xrSupport';
import { ARFlightHUD } from './components/ARFlightHUD';
import { WelcomeScreen } from './components/WelcomeScreen';
import { FlightInputManager } from './input/flightInput';
import {
  ARSessionPhase,
  FlightTelemetry,
  JoystickVector,
  OffscreenIndicatorState,
  XRSupportInfo,
} from './types/ar';

const INITIAL_TELEMETRY: FlightTelemetry = {
  phase: 'landed',
  enginesOn: false,
  throttle: 0.05,
  altitude: 0,
  offsetX: 0,
  offsetZ: 0,
  yawDeg: 0,
  speed: 0,
  gearDeployed: true,
  trackingLost: false,
  anchorMode: 'local-space',
  qrCameraAccessAvailable: true,
  qrDistanceMeters: null,
  rejectedQrMessage: null,
};

export default function App() {
  const [supportInfo, setSupportInfo] = useState<XRSupportInfo>({
    status: 'checking',
    headline: 'Checking WebXR AR support...',
    detail: 'Verifying camera and immersive spatial tracking availability.',
    recommendations: [],
  });
  const [arPhase, setArPhase] = useState<ARSessionPhase>('idle');
  const [telemetry, setTelemetry] = useState<FlightTelemetry>(INITIAL_TELEMETRY);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showLandscapeTip, setShowLandscapeTip] = useState(false);

  const arCanvasMountRef = useRef<HTMLDivElement | null>(null);
  const domOverlayRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<WebXRSpaceshipController | null>(null);
  const flightInputRef = useRef<FlightInputManager>(new FlightInputManager());
  const shownTipForSessionRef = useRef(false);
  const indicatorListenersRef = useRef<
    Set<(state: OffscreenIndicatorState) => void>
  >(new Set());

  const inARView =
    arPhase === 'searching_qr' ||
    arPhase === 'qr_detected' ||
    arPhase === 'spawned';

  const subscribeOffscreenIndicator = useCallback(
    (cb: (state: OffscreenIndicatorState) => void) => {
      indicatorListenersRef.current.add(cb);
      return () => {
        indicatorListenersRef.current.delete(cb);
      };
    },
    [],
  );

  const runSupportCheck = useCallback(() => {
    setSupportInfo({
      status: 'checking',
      headline: 'Checking WebXR AR support...',
      detail: 'Verifying camera and immersive spatial tracking availability.',
      recommendations: [],
    });
    void checkWebXRSupport().then((info) => {
      setSupportInfo(info);
    });
  }, []);

  useEffect(() => {
    runSupportCheck();
    const inputManager = flightInputRef.current;
    return () => {
      inputManager.attachTarget(null);
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, [runSupportCheck]);

  // Auto-dismiss the landscape recommendation after 5 seconds
  useEffect(() => {
    if (!showLandscapeTip) return;
    const timer = window.setTimeout(() => {
      setShowLandscapeTip(false);
    }, 5000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [showLandscapeTip]);

  const handleDismissLandscapeTip = useCallback(() => {
    setShowLandscapeTip(false);
  }, []);

  const handleStartAR = () => {
    if (!arCanvasMountRef.current) return;
    setErrorMessage(null);
    shownTipForSessionRef.current = false;
    setShowLandscapeTip(false);

    if (!controllerRef.current) {
      controllerRef.current = new WebXRSpaceshipController(
        arCanvasMountRef.current,
        domOverlayRef.current,
        {
          onPhaseChange: (phase) => {
            setArPhase(phase);
            if (phase === 'searching_qr' && !shownTipForSessionRef.current) {
              shownTipForSessionRef.current = true;
              setShowLandscapeTip(true);
            } else if (phase === 'idle' || phase === 'error') {
              shownTipForSessionRef.current = false;
              setShowLandscapeTip(false);
            }
          },
          onTelemetry: (nextTelemetry) => {
            setTelemetry(nextTelemetry);
          },
          onOffscreenIndicator: (indicatorState) => {
            indicatorListenersRef.current.forEach((cb) => cb(indicatorState));
          },
          onError: (msg) => {
            setErrorMessage(msg);
          },
          onSessionEnd: () => {
            shownTipForSessionRef.current = false;
            setShowLandscapeTip(false);
            flightInputRef.current.resetAxes();
            setTelemetry(INITIAL_TELEMETRY);
            indicatorListenersRef.current.forEach((cb) =>
              cb({ visible: false, dirX: 1, dirY: 0 }),
            );
          },
        },
      );
      flightInputRef.current.attachTarget(controllerRef.current);
    }

    void controllerRef.current.startAR();
  };

  const handleExitAR = () => {
    shownTipForSessionRef.current = false;
    setShowLandscapeTip(false);
    flightInputRef.current.resetAxes();
    void controllerRef.current?.stopAR();
  };

  const handleSpawnAircraft = () => {
    controllerRef.current?.spawnAircraft();
  };

  const handleResetGame = () => {
    flightInputRef.current.resetAxes();
    flightInputRef.current.dispatchAction('resetGame');
  };

  const handleJoystickChange = (vec: JoystickVector) => {
    flightInputRef.current.setMoveVector(vec);
  };

  const handleThrottleChange = (val: number) => {
    flightInputRef.current.setThrottle(val);
  };

  const handleTakeOff = () => {
    flightInputRef.current.dispatchAction('takeOff');
  };

  const handleLand = () => {
    flightInputRef.current.dispatchAction('land');
  };

  const handleToggleEngines = () => {
    flightInputRef.current.dispatchAction('toggleEngines');
  };

  const handleRotateRate = (rate: number) => {
    flightInputRef.current.setYawRate(rate);
  };

  const handleResetFlight = () => {
    flightInputRef.current.resetAxes();
    flightInputRef.current.dispatchAction('resetFlight');
  };

  const handleFireLaser = () => {
    flightInputRef.current.dispatchAction('fireLaser');
  };

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#FAF9F6]">
      {!inARView && (
        <WelcomeScreen
          supportInfo={supportInfo}
          isStarting={arPhase === 'starting'}
          errorMessage={errorMessage}
          onStartAR={handleStartAR}
          onRecheckSupport={runSupportCheck}
        />
      )}

      {/* Dedicated WebXR Three.js Canvas Mount */}
      <div
        ref={arCanvasMountRef}
        className={
          inARView
            ? 'fixed inset-0 z-10 h-full w-full'
            : 'pointer-events-none fixed inset-0 -z-10 h-full w-full opacity-0'
        }
      />

      {/* Dedicated WebXR DOM Overlay Root */}
      <div
        ref={domOverlayRef}
        className={
          inARView
            ? 'fixed inset-0 z-20 h-full w-full'
            : 'pointer-events-none fixed inset-0 -z-10 h-full w-full opacity-0'
        }
      >
        {inARView && (
          <ARFlightHUD
            phase={arPhase}
            telemetry={telemetry}
            errorMessage={errorMessage}
            showLandscapeTip={showLandscapeTip}
            onDismissLandscapeTip={handleDismissLandscapeTip}
            subscribeOffscreenIndicator={subscribeOffscreenIndicator}
            onSpawnAircraft={handleSpawnAircraft}
            onResetGame={handleResetGame}
            onJoystickChange={handleJoystickChange}
            onThrottleChange={handleThrottleChange}
            onTakeOff={handleTakeOff}
            onLand={handleLand}
            onToggleEngines={handleToggleEngines}
            onRotateRate={handleRotateRate}
            onResetFlight={handleResetFlight}
            onFireLaser={handleFireLaser}
            onExitAR={handleExitAR}
          />
        )}
      </div>
    </div>
  );
}
