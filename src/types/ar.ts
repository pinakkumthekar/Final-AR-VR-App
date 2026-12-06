export type XRSupportStatus = 'checking' | 'supported' | 'unsupported' | 'insecure';

export interface XRSupportInfo {
  status: XRSupportStatus;
  headline: string;
  detail: string;
  recommendations: string[];
}

export type ARSessionPhase =
  | 'idle'
  | 'starting'
  | 'searching_qr'
  | 'qr_detected'
  | 'spawned'
  | 'error';

export type FlightPhase = 'landed' | 'taking_off' | 'hovering' | 'landing';

export interface FlightTelemetry {
  phase: FlightPhase;
  enginesOn: boolean;
  throttle: number; // 0 to 1
  altitude: number; // meters relative to spawn origin
  offsetX: number; // meters relative to spawn origin
  offsetZ: number; // meters relative to spawn origin
  yawDeg: number; // degrees relative to spawn heading
  speed: number; // m/s
  gearDeployed: boolean;
  trackingLost: boolean;
  anchorMode: 'xr-anchor' | 'local-space';
  qrCameraAccessAvailable: boolean;
  qrDistanceMeters: number | null;
  rejectedQrMessage: string | null;
}

export interface JoystickVector {
  x: number; // -1 (left) to +1 (right)
  y: number; // -1 (forward/up on screen) to +1 (backward/down on screen)
}

export interface OffscreenIndicatorState {
  visible: boolean;
  dirX: number; // unit screen X (-1 left, +1 right)
  dirY: number; // unit screen Y (-1 up, +1 down)
}
