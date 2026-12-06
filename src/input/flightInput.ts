import { JoystickVector } from '../types/ar';

export type FlightActionCommand =
  | 'takeOff'
  | 'land'
  | 'toggleEngines'
  | 'fireLaser'
  | 'resetFlight'
  | 'resetGame';

export interface FlightControlTarget {
  setJoystick: (vec: JoystickVector) => void;
  setRotateDirection: (rate: number) => void;
  setThrottle: (value: number) => void;
  takeOff: () => void;
  land: () => void;
  toggleEngines: () => void;
  fireLaser: () => void;
  resetFlightPosition: () => void;
  resetGame: () => void;
}

export interface FlightInputAxes {
  moveX: number;
  moveY: number;
  yawRate: number;
  throttle: number;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

function clampZeroOne(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function applyAxisDeadzone(value: number, deadzone = 0.06): number {
  const clamped = clampUnit(value);
  const absVal = Math.abs(clamped);
  if (absVal <= deadzone) return 0;
  return Math.sign(clamped) * ((absVal - deadzone) / (1 - deadzone));
}

/**
 * Modular flight input router decoupled from UI components so touch controls
 * and future hardware controllers (Gamepad API) share a single flight interface.
 */
export class FlightInputManager {
  private target: FlightControlTarget | null = null;
  private axes: FlightInputAxes = {
    moveX: 0,
    moveY: 0,
    yawRate: 0,
    throttle: 0.05,
  };

  public attachTarget(target: FlightControlTarget | null): void {
    this.target = target;
  }

  public setMoveVector(vec: JoystickVector): void {
    this.axes.moveX = clampUnit(vec.x);
    this.axes.moveY = clampUnit(vec.y);
    this.target?.setJoystick({
      x: this.axes.moveX,
      y: this.axes.moveY,
    });
  }

  public setYawRate(rate: number): void {
    this.axes.yawRate = clampUnit(rate);
    this.target?.setRotateDirection(this.axes.yawRate);
  }

  public setThrottle(value: number): void {
    this.axes.throttle = clampZeroOne(value);
    this.target?.setThrottle(this.axes.throttle);
  }

  public dispatchAction(action: FlightActionCommand): void {
    if (!this.target) return;
    switch (action) {
      case 'takeOff':
        this.target.takeOff();
        break;
      case 'land':
        this.target.land();
        break;
      case 'toggleEngines':
        this.target.toggleEngines();
        break;
      case 'fireLaser':
        this.target.fireLaser();
        break;
      case 'resetFlight':
        this.target.resetFlightPosition();
        break;
      case 'resetGame':
        this.target.resetGame();
        break;
    }
  }

  public resetAxes(): void {
    this.axes.moveX = 0;
    this.axes.moveY = 0;
    this.axes.yawRate = 0;
    this.target?.setJoystick({ x: 0, y: 0 });
    this.target?.setRotateDirection(0);
  }
}
