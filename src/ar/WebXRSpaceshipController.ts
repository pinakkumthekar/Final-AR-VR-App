import jsQR from 'jsqr';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS,
  AUTHORIZED_QR_CODE_VALUE,
  QR_MARKER_SIZE_METERS,
} from '../config/qrConfig';
import {
  ARSessionPhase,
  FlightPhase,
  FlightTelemetry,
  JoystickVector,
  OffscreenIndicatorState,
} from '../types/ar';
import {
  LoadedSpaceshipAsset,
  loadSpaceshipAsset,
} from './createBrickSpaceship';
import { createQRMarkerIndicator, QRMarkerIndicator } from './createReticle';
import { LaserProjectileManager } from './laserProjectileSystem';
import { estimateQRMarkerPose } from './qrPoseEstimator';
import { XRCameraFrameReader } from './xrCameraFrameReader';
import { formatWebXRError } from './xrSupport';

interface ControllerCallbacks {
  onPhaseChange: (phase: ARSessionPhase) => void;
  onTelemetry: (telemetry: FlightTelemetry) => void;
  onOffscreenIndicator?: (state: OffscreenIndicatorState) => void;
  onError: (message: string) => void;
  onSessionEnd: () => void;
}

// Reusable math objects to avoid per-frame GC allocations
const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _shipWorldPos = new THREE.Vector3();
const _shipCamPos = new THREE.Vector3();
const _projVec = new THREE.Vector3();

const MAX_FLIGHT_RADIUS_METERS = 15.0;
const MIN_HOVER_ALTITUDE = AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS;
const MAX_HOVER_ALTITUDE = 1.35;
const DEFAULT_TAKEOFF_THROTTLE = 0.42;
const SPAWN_IDLE_THROTTLE = 0.05;
const QR_SCAN_INTERVAL_MS = 160;
const REJECTED_QR_BANNER_MS = 2600;

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function lerpAngleRad(from: number, to: number, alpha: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return from + diff * alpha;
}

export class WebXRSpaceshipController {
  private container: HTMLElement;
  private overlayRoot: HTMLElement | null;
  private callbacks: ControllerCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();

  private xrSession: XRSession | null = null;
  private hitTestSource: XRHitTestSource | null = null;
  private referenceSpace: XRReferenceSpace | null = null;
  private xrAnchor: XRAnchor | null = null;
  private pendingXRAnchorCreation = false;
  private cameraFrameReader: XRCameraFrameReader | null = null;

  private qrMarkerIndicator: QRMarkerIndicator;
  private spaceshipAsset: LoadedSpaceshipAsset | null = null;
  private laserManager = new LaserProjectileManager();

  // World-space anchor locked to validated QR code position (independent once spawned)
  private placementOriginGroup = new THREE.Group();
  private flightRigGroup = new THREE.Group();
  private originMarkerRing: THREE.Mesh;
  private shadowReceiverPlane: THREE.Mesh;
  private keyLight: THREE.DirectionalLight;

  private sessionPhase: ARSessionPhase = 'idle';
  private trackingLost = false;
  private lostTrackingElapsed = 0;

  // QR detection & marker pose state
  private hasValidQrPose = false;
  private hasSpawnedAircraft = false;
  private qrWorldPosition = new THREE.Vector3();
  private qrWorldYawRad = 0;
  private qrDistanceMeters: number | null = null;
  private lastQrScanTimestamp = 0;
  private cameraAccessAvailable = true;
  private framesWithoutCamera = 0;
  private rejectedQrMessage: string | null = null;
  private rejectedQrExpiresAt = 0;
  private recentHitTestPlaneY: number | null = null;
  private recentHitTestPos = new THREE.Vector3();

  // Flight state (relative to placementOriginGroup)
  private flightPhase: FlightPhase = 'landed';
  private enginesOn = false;
  private throttle = SPAWN_IDLE_THROTTLE;
  private enginePower = 0;
  private engineGlow = 0;
  private forwardThrust = 0;
  private joystick: JoystickVector = { x: 0, y: 0 };
  private rotateInput = 0;

  private offsetX = 0;
  private offsetZ = 0;
  private altitudeY = 0;
  private yawRad = 0;
  private targetYawRad = 0;
  private velX = 0;
  private velZ = 0;
  private pitchRad = 0;
  private rollRad = 0;
  private gearDeploy = 1;
  private laserFlashIntensity = 0;
  private isResettingFlight = false;

  private lastTelemetrySentAt = 0;
  private indicatorVisible = false;
  private indicatorDirX = 1;
  private indicatorDirY = 0;
  private lastIndicatorDirX = 1;
  private disposed = false;

  constructor(
    container: HTMLElement,
    overlayRoot: HTMLElement | null,
    callbacks: ControllerCallbacks,
  ) {
    this.container = container;
    this.overlayRoot = overlayRoot;
    this.callbacks = callbacks;

    const isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight,
    );
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = !isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.xr.enabled = true;

    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.addEventListener(
      'webglcontextlost',
      this.handleContextLost,
    );
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
    );
    this.container.appendChild(this.renderer.domElement);

    const gl = this.renderer.getContext();
    if (gl instanceof WebGL2RenderingContext) {
      this.cameraFrameReader = new XRCameraFrameReader(gl);
    }

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      65,
      (container.clientWidth || window.innerWidth) /
        (container.clientHeight || window.innerHeight),
      0.02,
      60,
    );

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 1.15);
    this.scene.add(hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff4e6, 2.2);
    this.keyLight.position.set(1.2, 2.4, 1.4);
    this.keyLight.castShadow = !isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 8;
    const d = 1.6;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.placementOriginGroup.add(this.keyLight);
    this.placementOriginGroup.add(this.keyLight.target);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.75);
    rimLight.position.set(-1.5, 1.2, -1.6);
    this.placementOriginGroup.add(rimLight);

    // Placement origin & flight hierarchy
    this.placementOriginGroup.name = 'ARSpawnOrigin';
    this.placementOriginGroup.visible = false;
    this.scene.add(this.placementOriginGroup);

    this.flightRigGroup.name = 'SpaceshipFlightRig';
    this.placementOriginGroup.add(this.flightRigGroup);

    // Subtle home-pad indicator ring at the QR spawn origin (0, 0, 0)
    this.originMarkerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.068, 0.076, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.originMarkerRing.position.y = 0.0015;
    this.placementOriginGroup.add(this.originMarkerRing);

    this.shadowReceiverPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2),
      new THREE.ShadowMaterial({ opacity: 0.34 }),
    );
    this.shadowReceiverPlane.position.y = 0.001;
    this.shadowReceiverPlane.receiveShadow = true;
    this.placementOriginGroup.add(this.shadowReceiverPlane);

    this.qrMarkerIndicator = createQRMarkerIndicator();
    this.scene.add(this.qrMarkerIndicator.group);

    window.addEventListener('resize', this.handleResize);
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onError(
      'Graphics context was interrupted by the device. Please restart AR.',
    );
  };

  private handleContextRestored = () => {
    this.emitTelemetry(true);
  };

  private handleResize = () => {
    if (this.disposed || this.renderer.xr.isPresenting) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  public async startAR(): Promise<void> {
    if (this.disposed) return;

    const nav = navigator as Navigator & { xr?: XRSystem };
    if (!window.isSecureContext || !nav.xr) {
      const msg = !window.isSecureContext
        ? 'WebXR requires an HTTPS connection.'
        : 'WebXR is not supported in this browser.';
      this.setPhase('error');
      this.callbacks.onError(msg);
      return;
    }

    this.setPhase('starting');

    try {
      const sessionInit: XRSessionInit = {
        requiredFeatures: [],
        optionalFeatures: [
          'camera-access',
          'hit-test',
          'dom-overlay',
          'local-floor',
          'anchors',
        ],
      };
      if (this.overlayRoot) {
        sessionInit.domOverlay = { root: this.overlayRoot };
      }

      // Invoke requestSession synchronously within the user gesture
      const sessionPromise = nav.xr.requestSession('immersive-ar', sessionInit);
      const assetPromise = this.spaceshipAsset
        ? Promise.resolve(this.spaceshipAsset)
        : loadSpaceshipAsset();

      const [session, asset] = await Promise.all([sessionPromise, assetPromise]);
      if (!this.spaceshipAsset) {
        this.spaceshipAsset = asset;
        this.flightRigGroup.add(asset.root);
        this.placementOriginGroup.add(asset.landingShadowDisc);
      }
      if (this.disposed) {
        await session.end();
        return;
      }

      this.xrSession = session;
      session.addEventListener('end', this.handleXRSessionEnd);

      this.renderer.xr.setReferenceSpaceType('local');
      await this.renderer.xr.setSession(session);

      this.referenceSpace =
        this.renderer.xr.getReferenceSpace() ??
        (await session.requestReferenceSpace('local'));

      // Optional hit-test source to refine horizontal surface elevation when available
      try {
        const viewerSpace = await session.requestReferenceSpace('viewer');
        this.hitTestSource =
          (await session.requestHitTestSource?.({ space: viewerSpace })) ?? null;
      } catch {
        this.hitTestSource = null;
      }

      const enabledFeatures = (session as XRSession & { enabledFeatures?: string[] })
        .enabledFeatures;
      this.cameraAccessAvailable = enabledFeatures
        ? enabledFeatures.includes('camera-access')
        : true;
      this.framesWithoutCamera = 0;

      this.resetAllQRAndFlightState();

      this.setPhase('searching_qr');
      this.clock.start();
      this.renderer.setAnimationLoop(this.renderXRFrame);
      this.emitTelemetry(true);
    } catch (err) {
      const message = formatWebXRError(err);
      await this.cleanupSessionOnly();
      this.setPhase('error');
      this.callbacks.onError(message);
    }
  }

  /**
   * Spawns a single aircraft directly above the validated QR marker center
   * with a small vertical offset, then decouples it from QR tracking.
   */
  public spawnAircraft(): void {
    if (
      this.sessionPhase !== 'qr_detected' ||
      !this.hasValidQrPose ||
      this.hasSpawnedAircraft
    ) {
      return;
    }

    this.hasSpawnedAircraft = true;
    this.placementOriginGroup.position.copy(this.qrWorldPosition);
    this.placementOriginGroup.quaternion.setFromAxisAngle(
      _upVec,
      this.qrWorldYawRad,
    );
    this.pendingXRAnchorCreation = true;

    // Spawn hovering slightly above the QR center, oriented horizontally
    this.flightPhase = 'hovering';
    this.enginesOn = true;
    this.throttle = SPAWN_IDLE_THROTTLE;
    this.enginePower = 0.34;
    this.engineGlow = 0.52;
    this.forwardThrust = 0;
    this.joystick = { x: 0, y: 0 };
    this.rotateInput = 0;
    this.offsetX = 0;
    this.offsetZ = 0;
    this.altitudeY = AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS;
    this.yawRad = 0;
    this.targetYawRad = 0;
    this.velX = 0;
    this.velZ = 0;
    this.pitchRad = 0;
    this.rollRad = 0;
    this.gearDeploy = 0;
    this.laserFlashIntensity = 0;
    this.isResettingFlight = false;

    const restY = this.spaceshipAsset?.groundRestOffsetY ?? 0.04;
    this.spaceshipAsset?.setLandingGearDeployment(this.gearDeploy);
    this.flightRigGroup.position.set(0, restY + this.altitudeY, 0);
    this.flightRigGroup.rotation.set(0, 0, 0);

    // Hide QR marker overlay and show aircraft independently
    this.qrMarkerIndicator.group.visible = false;
    this.placementOriginGroup.visible = true;
    this.rejectedQrMessage = null;

    this.setPhase('spawned');
    this.emitTelemetry(true);
  }

  /**
   * Resets the game: removes the spawned aircraft, clears the QR validation & world anchor,
   * and requires the authorized QR code to be scanned again.
   */
  public resetGame(): void {
    if (!this.xrSession) return;
    this.resetAllQRAndFlightState();
    this.setPhase('searching_qr');
    this.emitTelemetry(true);
  }

  public setJoystick(vec: JoystickVector): void {
    this.joystick.x = THREE.MathUtils.clamp(vec.x, -1, 1);
    this.joystick.y = THREE.MathUtils.clamp(vec.y, -1, 1);
  }

  public setThrottle(value: number): void {
    this.throttle = THREE.MathUtils.clamp(value, 0, 1);
    this.emitTelemetry(true);
  }

  public setRotateDirection(rate: number): void {
    this.rotateInput = THREE.MathUtils.clamp(rate, -1, 1);
  }

  public toggleEngines(): void {
    if (this.sessionPhase !== 'spawned') return;
    this.enginesOn = !this.enginesOn;
    if (!this.enginesOn && this.flightPhase !== 'landed') {
      this.flightPhase = 'landing';
    }
    this.emitTelemetry(true);
  }

  public takeOff(): void {
    if (this.sessionPhase !== 'spawned') return;
    this.isResettingFlight = false;
    this.enginesOn = true;
    if (this.throttle < 0.25) {
      this.throttle = DEFAULT_TAKEOFF_THROTTLE;
    }
    if (this.flightPhase === 'landed' || this.flightPhase === 'landing') {
      this.flightPhase = 'taking_off';
    }
    this.emitTelemetry(true);
  }

  public land(): void {
    if (this.sessionPhase !== 'spawned') return;
    this.isResettingFlight = false;
    if (this.flightPhase !== 'landed') {
      this.flightPhase = 'landing';
    }
    this.emitTelemetry(true);
  }

  public resetFlightPosition(): void {
    if (this.sessionPhase !== 'spawned') return;
    this.isResettingFlight = true;
    this.joystick.x = 0;
    this.joystick.y = 0;
    this.rotateInput = 0;
    this.targetYawRad = 0;
    if (this.flightPhase !== 'landed') {
      this.flightPhase = 'landing';
    } else {
      this.enginesOn = false;
      this.throttle = SPAWN_IDLE_THROTTLE;
    }
    this.emitTelemetry(true);
  }

  public fireLaser(): void {
    if (this.sessionPhase !== 'spawned' || !this.spaceshipAsset) return;
    const muzzle = this.spaceshipAsset.cannonMuzzleAnchor;
    if (!muzzle) return;

    this.laserFlashIntensity = 1.0;
    this.laserManager.fireFromMuzzle(
      muzzle,
      this.placementOriginGroup,
      3.4,
      1.5,
      1.0,
    );
  }

  public async stopAR(): Promise<void> {
    const session = this.xrSession;
    await this.cleanupSessionOnly();
    if (session) {
      try {
        await session.end();
      } catch {
        // Session may already be ending
      }
    }
    this.setPhase('idle');
    this.callbacks.onSessionEnd();
  }

  private handleXRSessionEnd = () => {
    void this.cleanupSessionOnly().then(() => {
      if (!this.disposed) {
        this.setPhase('idle');
        this.callbacks.onSessionEnd();
      }
    });
  };

  private clearXRAnchor(): void {
    if (this.xrAnchor) {
      try {
        this.xrAnchor.delete();
      } catch {
        // Ignore if anchor already disposed
      }
      this.xrAnchor = null;
    }
  }

  private async cleanupSessionOnly(): Promise<void> {
    this.renderer.setAnimationLoop(null);

    if (this.hitTestSource) {
      try {
        this.hitTestSource.cancel();
      } catch {
        // Ignore cancellation error
      }
      this.hitTestSource = null;
    }

    this.resetAllQRAndFlightState();
    this.referenceSpace = null;

    if (this.xrSession) {
      this.xrSession.removeEventListener('end', this.handleXRSessionEnd);
      this.xrSession = null;
    }
  }

  private resetAllQRAndFlightState(): void {
    this.clearXRAnchor();
    this.pendingXRAnchorCreation = false;
    this.hasValidQrPose = false;
    this.hasSpawnedAircraft = false;
    this.qrDistanceMeters = null;
    this.rejectedQrMessage = null;
    this.rejectedQrExpiresAt = 0;
    this.recentHitTestPlaneY = null;

    this.qrMarkerIndicator.group.visible = false;
    this.placementOriginGroup.visible = false;

    this.flightPhase = 'landed';
    this.enginesOn = false;
    this.throttle = SPAWN_IDLE_THROTTLE;
    this.enginePower = 0;
    this.engineGlow = 0;
    this.forwardThrust = 0;
    this.joystick = { x: 0, y: 0 };
    this.rotateInput = 0;
    this.offsetX = 0;
    this.offsetZ = 0;
    this.altitudeY = 0;
    this.yawRad = 0;
    this.targetYawRad = 0;
    this.velX = 0;
    this.velZ = 0;
    this.pitchRad = 0;
    this.rollRad = 0;
    this.gearDeploy = 1;
    this.laserFlashIntensity = 0;
    this.isResettingFlight = false;
    this.laserManager.clear();

    this.spaceshipAsset?.setLandingGearDeployment(1);
    const restY = this.spaceshipAsset?.groundRestOffsetY ?? 0;
    this.flightRigGroup.position.set(0, restY, 0);
    this.flightRigGroup.rotation.set(0, 0, 0);

    if (this.indicatorVisible) {
      this.indicatorVisible = false;
      this.callbacks.onOffscreenIndicator?.({
        visible: false,
        dirX: 1,
        dirY: 0,
      });
    }
    this.indicatorDirX = 1;
    this.indicatorDirY = 0;
    this.lastIndicatorDirX = 1;
  }

  private renderXRFrame = (timestamp: number, frame?: XRFrame): void => {
    if (this.disposed) return;

    const delta = Math.min(this.clock.getDelta(), 0.1);
    const elapsed = this.clock.elapsedTime;

    // Clear expired rejected QR banner
    if (this.rejectedQrMessage && performance.now() > this.rejectedQrExpiresAt) {
      this.rejectedQrMessage = null;
      this.emitTelemetry(true);
    }

    // 1. Check world-tracking pose validity
    let viewerPose: XRViewerPose | null = null;
    if (frame && this.referenceSpace) {
      viewerPose = frame.getViewerPose(this.referenceSpace) ?? null;
      if (!viewerPose) {
        this.lostTrackingElapsed += delta;
        if (this.lostTrackingElapsed > 0.45 && !this.trackingLost) {
          this.trackingLost = true;
          this.emitTelemetry(true);
        }
      } else {
        this.lostTrackingElapsed = 0;
        if (this.trackingLost) {
          this.trackingLost = false;
          this.emitTelemetry(true);
        }
      }
    }

    // 2. While scanning/waiting to spawn, read optional hit-test elevation + scan QR code
    if (
      (this.sessionPhase === 'searching_qr' ||
        this.sessionPhase === 'qr_detected') &&
      frame &&
      viewerPose &&
      this.referenceSpace
    ) {
      if (this.hitTestSource) {
        const hitResults = frame.getHitTestResults(this.hitTestSource);
        if (hitResults.length > 0) {
          const hitPose = hitResults[0].getPose(this.referenceSpace);
          if (hitPose) {
            _mat4.fromArray(hitPose.transform.matrix);
            _mat4.decompose(_pos, _quat, _scale);
            this.recentHitTestPlaneY = _pos.y;
            this.recentHitTestPos.copy(_pos);
          }
        }
      }

      if (timestamp - this.lastQrScanTimestamp >= QR_SCAN_INTERVAL_MS) {
        this.lastQrScanTimestamp = timestamp;
        this.scanFrameForQRCode(viewerPose);
      }

      if (this.hasValidQrPose) {
        this.qrMarkerIndicator.group.position.copy(this.qrWorldPosition);
        this.qrMarkerIndicator.group.quaternion.setFromAxisAngle(
          _upVec,
          this.qrWorldYawRad,
        );
        this.qrMarkerIndicator.group.visible = true;
        this.qrMarkerIndicator.updatePulse(elapsed);
      }
    }

    // 3. Create or sync hardware XRAnchor once aircraft is spawned (independent of QR)
    if (this.sessionPhase === 'spawned' && frame && this.referenceSpace) {
      if (this.pendingXRAnchorCreation) {
        this.pendingXRAnchorCreation = false;
        const frameWithAnchor = frame as XRFrame & {
          createAnchor?: (
            pose: XRRigidTransform,
            space: XRSpace,
          ) => Promise<XRAnchor>;
        };
        if (typeof frameWithAnchor.createAnchor === 'function') {
          const anchorPose = new XRRigidTransform(
            {
              x: this.placementOriginGroup.position.x,
              y: this.placementOriginGroup.position.y,
              z: this.placementOriginGroup.position.z,
              w: 1,
            },
            {
              x: this.placementOriginGroup.quaternion.x,
              y: this.placementOriginGroup.quaternion.y,
              z: this.placementOriginGroup.quaternion.z,
              w: this.placementOriginGroup.quaternion.w,
            },
          );
          void frameWithAnchor
            .createAnchor(anchorPose, this.referenceSpace)
            .then((anchor) => {
              if (!this.disposed && this.hasSpawnedAircraft) {
                this.clearXRAnchor();
                this.xrAnchor = anchor;
                this.emitTelemetry(true);
              } else {
                anchor.delete();
              }
            })
            .catch(() => {
              // Fallback safely to local reference space
            });
        }
      }

      if (this.xrAnchor) {
        const anchorPose = frame.getPose(
          this.xrAnchor.anchorSpace,
          this.referenceSpace,
        );
        if (anchorPose) {
          _mat4.fromArray(anchorPose.transform.matrix);
          _mat4.decompose(_pos, _quat, _scale);
          this.placementOriginGroup.position.copy(_pos);
        }
      }

      this.updateFlightPhysics(delta, elapsed);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.sessionPhase === 'spawned') {
      this.updateOffscreenIndicator(delta);
    } else if (this.indicatorVisible) {
      this.indicatorVisible = false;
      this.callbacks.onOffscreenIndicator?.({
        visible: false,
        dirX: 1,
        dirY: 0,
      });
    }

    if (elapsed - this.lastTelemetrySentAt > 0.08) {
      this.emitTelemetry(false);
    }
  };

  private scanFrameForQRCode(viewerPose: XRViewerPose): void {
    if (!this.cameraFrameReader || !viewerPose.views.length) return;

    interface XRCameraHandle {
      width: number;
      height: number;
    }

    const view = viewerPose.views[0] as XRView & {
      camera?: XRCameraHandle;
    };
    const xrCamera = view.camera;

    if (!xrCamera) {
      this.framesWithoutCamera += 1;
      if (this.framesWithoutCamera > 8 && this.cameraAccessAvailable) {
        this.cameraAccessAvailable = false;
        this.callbacks.onError(
          'WebXR raw camera access is unavailable on this browser, so QR code scanning cannot read camera frames.',
        );
        this.emitTelemetry(true);
      }
      return;
    }

    this.framesWithoutCamera = 0;
    if (!this.cameraAccessAvailable) {
      this.cameraAccessAvailable = true;
    }

    const binding = this.renderer.xr.getBinding() as unknown as {
      getCameraImage?: (camera: XRCameraHandle) => WebGLTexture | null;
    } | null;
    const glTexture = binding?.getCameraImage?.(xrCamera) ?? null;
    if (!glTexture) return;

    const pixelBuffer = this.cameraFrameReader.readCameraPixels(
      glTexture,
      xrCamera.width,
      xrCamera.height,
    );
    if (!pixelBuffer) return;

    const decoded = jsQR(
      pixelBuffer.data,
      pixelBuffer.width,
      pixelBuffer.height,
      { inversionAttempts: 'attemptBoth' },
    );

    if (!decoded) return;

    // Reject any QR code that does not match the authorized value
    if (decoded.data !== AUTHORIZED_QR_CODE_VALUE) {
      this.rejectedQrMessage = `Unauthorized QR code rejected. Scan "${AUTHORIZED_QR_CODE_VALUE}".`;
      this.rejectedQrExpiresAt = performance.now() + REJECTED_QR_BANNER_MS;
      this.emitTelemetry(true);
      return;
    }

    // Valid QR code decoded — compute 3D marker pose from 10x10 cm corners
    const estimate = estimateQRMarkerPose(
      decoded.location,
      pixelBuffer.width,
      pixelBuffer.height,
      view.projectionMatrix,
      view.transform.matrix,
      QR_MARKER_SIZE_METERS,
    );

    if (!estimate) return;

    // Cross-check horizontal surface elevation with hit-test plane when nearby
    if (this.recentHitTestPlaneY !== null) {
      const horizDist = Math.hypot(
        estimate.worldPosition.x - this.recentHitTestPos.x,
        estimate.worldPosition.z - this.recentHitTestPos.z,
      );
      const vertDiff = Math.abs(
        estimate.worldPosition.y - this.recentHitTestPlaneY,
      );
      if (horizDist < 0.35 && vertDiff < 0.15) {
        estimate.worldPosition.y = THREE.MathUtils.lerp(
          estimate.worldPosition.y,
          this.recentHitTestPlaneY,
          0.6,
        );
      }
    }

    this.rejectedQrMessage = null;

    if (!this.hasValidQrPose) {
      this.qrWorldPosition.copy(estimate.worldPosition);
      this.qrWorldYawRad = estimate.worldYawRad;
      this.hasValidQrPose = true;
    } else {
      // Smooth consecutive QR pose detections to minimize marker jitter
      this.qrWorldPosition.lerp(estimate.worldPosition, 0.35);
      this.qrWorldYawRad = lerpAngleRad(
        this.qrWorldYawRad,
        estimate.worldYawRad,
        0.35,
      );
    }

    this.qrDistanceMeters = estimate.distanceMeters;

    if (this.sessionPhase === 'searching_qr') {
      this.setPhase('qr_detected');
    }
    this.emitTelemetry(true);
  }

  private updateFlightPhysics(delta: number, elapsed: number): void {
    const canFlyHorizontallyNow =
      this.enginesOn &&
      this.flightPhase !== 'landed' &&
      !this.isResettingFlight &&
      this.altitudeY > 0.04;
    const maxHorizSpeed = (0.35 + this.throttle * 1.15) * 1.15;
    const forwardInputNow = canFlyHorizontallyNow
      ? Math.max(0, -this.joystick.y)
      : 0;
    const forwardVel =
      this.velX * -Math.sin(this.yawRad) + this.velZ * -Math.cos(this.yawRad);
    const forwardSpeedRatio = THREE.MathUtils.clamp(
      forwardVel / Math.max(maxHorizSpeed, 0.35),
      0,
      1,
    );
    const rawForwardDrive = canFlyHorizontallyNow
      ? THREE.MathUtils.clamp(
          forwardSpeedRatio * 0.65 + forwardInputNow * 0.35,
          0,
          1,
        )
      : 0;

    let targetFlamePower = 0;
    let targetEngineGlow = 0;
    let targetForwardThrust = 0;

    if (!this.enginesOn) {
      targetFlamePower = 0;
      targetEngineGlow = 0;
      targetForwardThrust = 0;
    } else if (this.flightPhase === 'landed') {
      targetFlamePower = 0;
      targetEngineGlow = 0.24;
      targetForwardThrust = 0;
    } else if (this.flightPhase === 'taking_off') {
      const targetAlt =
        MIN_HOVER_ALTITUDE +
        this.throttle * (MAX_HOVER_ALTITUDE - MIN_HOVER_ALTITUDE);
      const liftProgress = THREE.MathUtils.clamp(
        this.altitudeY / Math.max(targetAlt, 0.08),
        0,
        1,
      );
      const climbBoost = 0.14 * (1 - liftProgress * 0.5);
      targetForwardThrust = rawForwardDrive;
      targetFlamePower = THREE.MathUtils.clamp(
        0.18 +
          liftProgress * (0.16 + this.throttle * 0.06) +
          climbBoost +
          Math.pow(targetForwardThrust, 0.85) * 0.52,
        0,
        1,
      );
      targetEngineGlow = THREE.MathUtils.clamp(0.32 + targetFlamePower * 0.65, 0, 1);
    } else if (this.flightPhase === 'landing') {
      const descentScale = THREE.MathUtils.smoothstep(this.altitudeY, 0.01, 0.12);
      targetForwardThrust = rawForwardDrive * descentScale;
      targetFlamePower =
        (0.28 + Math.pow(targetForwardThrust, 0.85) * 0.55) * descentScale;
      targetEngineGlow = this.isResettingFlight
        ? 0.38 * descentScale
        : 0.24 + 0.36 * descentScale;
    } else {
      // Airborne hovering and flying
      const targetAlt =
        MIN_HOVER_ALTITUDE +
        this.throttle * (MAX_HOVER_ALTITUDE - MIN_HOVER_ALTITUDE);
      const climbDelta = Math.max(0, targetAlt - this.altitudeY);
      const climbBoost = Math.min(0.14, climbDelta * 0.28);
      const hoverBase = 0.28 + this.throttle * 0.05;

      targetForwardThrust = rawForwardDrive;
      targetFlamePower = THREE.MathUtils.clamp(
        hoverBase + Math.pow(targetForwardThrust, 0.85) * 0.66 + climbBoost,
        0,
        1,
      );
      targetEngineGlow = THREE.MathUtils.clamp(0.42 + targetFlamePower * 0.58, 0, 1);
    }

    this.enginePower = THREE.MathUtils.damp(
      this.enginePower,
      targetFlamePower,
      6.5,
      delta,
    );
    this.engineGlow = THREE.MathUtils.damp(
      this.engineGlow,
      targetEngineGlow,
      6.5,
      delta,
    );
    this.forwardThrust = THREE.MathUtils.damp(
      this.forwardThrust,
      targetForwardThrust,
      4.5,
      delta,
    );

    if (this.rotateInput !== 0) {
      this.isResettingFlight = false;
      this.targetYawRad += this.rotateInput * (1.9 * 1.15 * 1.30) * delta;
    }

    this.yawRad = THREE.MathUtils.damp(this.yawRad, this.targetYawRad, 9, delta);

    let targetAltitude = 0;
    if (this.flightPhase === 'taking_off') {
      targetAltitude =
        MIN_HOVER_ALTITUDE +
        this.throttle * (MAX_HOVER_ALTITUDE - MIN_HOVER_ALTITUDE);
      this.altitudeY = THREE.MathUtils.damp(
        this.altitudeY,
        targetAltitude,
        4.2,
        delta,
      );
      if (Math.abs(this.altitudeY - targetAltitude) < 0.025) {
        this.flightPhase = 'hovering';
      }
    } else if (this.flightPhase === 'hovering') {
      targetAltitude =
        MIN_HOVER_ALTITUDE +
        this.throttle * (MAX_HOVER_ALTITUDE - MIN_HOVER_ALTITUDE);
      this.altitudeY = THREE.MathUtils.damp(
        this.altitudeY,
        targetAltitude,
        3.8 * 0.7,
        delta,
      );
    } else if (this.flightPhase === 'landing') {
      this.altitudeY = THREE.MathUtils.damp(this.altitudeY, 0, 4.6, delta);
      if (this.altitudeY < 0.008) {
        this.altitudeY = 0;
        this.flightPhase = 'landed';
        if (this.isResettingFlight) {
          this.enginesOn = false;
          this.throttle = SPAWN_IDLE_THROTTLE;
        }
        this.isResettingFlight = false;
      }
    } else {
      this.altitudeY = THREE.MathUtils.damp(this.altitudeY, 0, 8, delta);
    }

    if (this.isResettingFlight) {
      this.offsetX = THREE.MathUtils.damp(this.offsetX, 0, 5.5, delta);
      this.offsetZ = THREE.MathUtils.damp(this.offsetZ, 0, 5.5, delta);
      this.velX = THREE.MathUtils.damp(this.velX, 0, 8, delta);
      this.velZ = THREE.MathUtils.damp(this.velZ, 0, 8, delta);
      this.pitchRad = THREE.MathUtils.damp(this.pitchRad, 0, 8, delta);
      this.rollRad = THREE.MathUtils.damp(this.rollRad, 0, 8, delta);

      if (
        Math.hypot(this.offsetX, this.offsetZ) < 0.01 &&
        Math.abs(this.yawRad) < 0.02 &&
        this.flightPhase === 'landed'
      ) {
        this.offsetX = 0;
        this.offsetZ = 0;
        this.yawRad = 0;
        this.targetYawRad = 0;
        this.isResettingFlight = false;
      }
    } else {
      const canFlyHorizontally =
        this.enginesOn && this.flightPhase !== 'landed' && this.altitudeY > 0.04;

      const maxSpeed = (0.35 + this.throttle * 1.15) * 1.15;
      let targetVelX = 0;
      let targetVelZ = 0;

      if (canFlyHorizontally) {
        const forwardInput = -this.joystick.y;
        const strafeInput = this.joystick.x;

        const sinY = Math.sin(this.yawRad);
        const cosY = Math.cos(this.yawRad);

        const dirX = -sinY * forwardInput + cosY * strafeInput;
        const dirZ = -cosY * forwardInput - sinY * strafeInput;

        targetVelX = dirX * maxSpeed;
        targetVelZ = dirZ * maxSpeed;
      }

      this.velX = THREE.MathUtils.damp(this.velX, targetVelX, 6.5, delta);
      this.velZ = THREE.MathUtils.damp(this.velZ, targetVelZ, 6.5, delta);

      this.offsetX += this.velX * delta;
      this.offsetZ += this.velZ * delta;

      const dist = Math.hypot(this.offsetX, this.offsetZ);
      if (dist > MAX_FLIGHT_RADIUS_METERS) {
        const clampScale = MAX_FLIGHT_RADIUS_METERS / dist;
        this.offsetX *= clampScale;
        this.offsetZ *= clampScale;
      }

      const targetPitch = 0;
      const targetRoll = canFlyHorizontally
        ? -this.joystick.x * 0.28 - this.rotateInput * 0.16
        : 0;
      this.pitchRad = THREE.MathUtils.damp(this.pitchRad, targetPitch, 8, delta);
      this.rollRad = THREE.MathUtils.damp(this.rollRad, targetRoll, 8, delta);
    }

    const hoverBob =
      this.flightPhase === 'hovering' ? Math.sin(elapsed * 2.8) * 0.012 : 0;

    // Retract landing gear during take-off/flight; extend on landing/idle
    const targetGearDeploy =
      this.flightPhase === 'taking_off' || this.flightPhase === 'hovering'
        ? 0
        : 1;
    this.gearDeploy = THREE.MathUtils.damp(
      this.gearDeploy,
      targetGearDeploy,
      5.2,
      delta,
    );

    this.laserFlashIntensity = THREE.MathUtils.damp(
      this.laserFlashIntensity,
      0,
      14.0,
      delta,
    );

    const restY = this.spaceshipAsset?.groundRestOffsetY ?? 0.04;

    this.flightRigGroup.position.set(
      this.offsetX,
      restY + Math.max(0, this.altitudeY + hoverBob),
      this.offsetZ,
    );
    this.flightRigGroup.rotation.order = 'YXZ';
    this.flightRigGroup.rotation.set(this.pitchRad, this.yawRad, this.rollRad);

    if (this.spaceshipAsset) {
      const shadow = this.spaceshipAsset.landingShadowDisc;
      shadow.position.set(this.offsetX, 0.002, this.offsetZ);
      const heightRatio = THREE.MathUtils.clamp(this.altitudeY / 1.1, 0, 1);
      const shadowScale = 1 + heightRatio * 0.65;
      shadow.scale.set(shadowScale, shadowScale, 1);
      const mat = shadow.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.lerp(0.72, 0.2, heightRatio);

      this.spaceshipAsset.setLandingGearDeployment(this.gearDeploy);
      this.spaceshipAsset.updateEffects(
        delta,
        elapsed,
        this.enginePower,
        this.laserFlashIntensity,
        this.engineGlow,
        this.forwardThrust,
      );
    }

    this.laserManager.update(delta);
  }

  private updateOffscreenIndicator(delta: number): void {
    const callback = this.callbacks.onOffscreenIndicator;
    if (!callback) return;

    const xrCam = this.renderer.xr.isPresenting
      ? this.renderer.xr.getCamera()
      : this.camera;
    const activeCam: THREE.Camera =
      'cameras' in xrCam &&
      Array.isArray((xrCam as THREE.ArrayCamera).cameras) &&
      (xrCam as THREE.ArrayCamera).cameras.length > 0
        ? (xrCam as THREE.ArrayCamera).cameras[0]
        : this.camera;

    this.flightRigGroup.updateWorldMatrix(true, false);
    if (!this.renderer.xr.isPresenting) {
      activeCam.updateMatrixWorld();
      activeCam.matrixWorldInverse.copy(activeCam.matrixWorld).invert();
    }

    this.flightRigGroup.getWorldPosition(_shipWorldPos);
    _shipCamPos.copy(_shipWorldPos).applyMatrix4(activeCam.matrixWorldInverse);

    let isOffscreen = this.indicatorVisible;
    if (_shipCamPos.z < -0.05) {
      _projVec.copy(_shipWorldPos).project(activeCam);
      const absX = Math.abs(_projVec.x);
      const absY = Math.abs(_projVec.y);
      if (!this.indicatorVisible) {
        isOffscreen = absX > 0.96 || absY > 0.92;
      } else {
        isOffscreen = _shipCamPos.z >= -0.08 || absX > 0.84 || absY > 0.8;
      }
    } else {
      // Ship is behind or intersecting the camera plane
      isOffscreen = true;
    }

    if (!isOffscreen) {
      if (this.indicatorVisible) {
        this.indicatorVisible = false;
        callback({
          visible: false,
          dirX: this.indicatorDirX,
          dirY: this.indicatorDirY,
        });
      }
      return;
    }

    // Continuous screen-space direction vector (remains stable even when behind camera)
    const projElems = activeCam.projectionMatrix.elements;
    const fx = projElems[0] || 1;
    const fy = projElems[5] || 1;
    let dx = _shipCamPos.x * fx;
    let dy = -_shipCamPos.y * fy;

    const len = Math.hypot(dx, dy);
    if (len < 1e-4) {
      dx = this.lastIndicatorDirX || 1;
      dy = 0;
    } else {
      dx /= len;
      dy /= len;
      if (Math.abs(dx) > 0.08) {
        this.lastIndicatorDirX = Math.sign(dx);
      }
    }

    if (!this.indicatorVisible) {
      this.indicatorDirX = dx;
      this.indicatorDirY = dy;
      this.indicatorVisible = true;
    } else {
      this.indicatorDirX = THREE.MathUtils.damp(
        this.indicatorDirX,
        dx,
        18,
        delta,
      );
      this.indicatorDirY = THREE.MathUtils.damp(
        this.indicatorDirY,
        dy,
        18,
        delta,
      );
      const smoothedLen = Math.hypot(this.indicatorDirX, this.indicatorDirY);
      if (smoothedLen > 1e-4) {
        this.indicatorDirX /= smoothedLen;
        this.indicatorDirY /= smoothedLen;
      }
    }

    callback({
      visible: true,
      dirX: this.indicatorDirX,
      dirY: this.indicatorDirY,
    });
  }

  private setPhase(phase: ARSessionPhase): void {
    this.sessionPhase = phase;
    this.callbacks.onPhaseChange(phase);
  }

  private emitTelemetry(force: boolean): void {
    const now = this.clock.elapsedTime;
    if (!force && now - this.lastTelemetrySentAt < 0.08) return;
    this.lastTelemetrySentAt = now;

    const normalizedYaw =
      (((THREE.MathUtils.radToDeg(this.yawRad) % 360) + 540) % 360) - 180;

    this.callbacks.onTelemetry({
      phase: this.flightPhase,
      enginesOn: this.enginesOn,
      throttle: this.throttle,
      altitude: Math.max(0, this.altitudeY),
      offsetX: this.offsetX,
      offsetZ: this.offsetZ,
      yawDeg: Math.round(normalizedYaw),
      speed: Math.hypot(this.velX, this.velZ),
      gearDeployed: this.gearDeploy > 0.5,
      trackingLost: this.trackingLost,
      anchorMode: this.xrAnchor ? 'xr-anchor' : 'local-space',
      qrCameraAccessAvailable: this.cameraAccessAvailable,
      qrDistanceMeters: this.qrDistanceMeters,
      rejectedQrMessage: this.rejectedQrMessage,
    });
  }

  public dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener(
      'webglcontextlost',
      this.handleContextLost,
    );
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
    );

    void this.cleanupSessionOnly();
    this.laserManager.dispose();
    this.spaceshipAsset?.dispose();
    this.spaceshipAsset = null;
    this.cameraFrameReader?.dispose();
    this.cameraFrameReader = null;
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
