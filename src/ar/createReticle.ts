import * as THREE from 'three';
import {
  AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS,
  QR_MARKER_SIZE_METERS,
} from '../config/qrConfig';

export interface QRMarkerIndicator {
  group: THREE.Group;
  updatePulse: (elapsedSeconds: number) => void;
}

/**
 * Builds a 10x10 cm horizontal 3D lock indicator matching the physical printed QR marker
 * plus a subtle vertical beacon showing the aircraft spawn center offset.
 */
export function createQRMarkerIndicator(): QRMarkerIndicator {
  const group = new THREE.Group();
  group.name = 'QRMarkerLockIndicator';
  group.visible = false;

  const half = QR_MARKER_SIZE_METERS * 0.5;

  const frameMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const accentMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Square perimeter outline (10 x 10 cm)
  const barThickness = 0.004;
  const barLen = QR_MARKER_SIZE_METERS + barThickness;

  const topBar = new THREE.Mesh(
    new THREE.PlaneGeometry(barLen, barThickness).rotateX(-Math.PI / 2),
    frameMat,
  );
  topBar.position.set(0, 0.002, -half);
  group.add(topBar);

  const bottomBar = new THREE.Mesh(
    new THREE.PlaneGeometry(barLen, barThickness).rotateX(-Math.PI / 2),
    frameMat,
  );
  bottomBar.position.set(0, 0.002, half);
  group.add(bottomBar);

  const leftBar = new THREE.Mesh(
    new THREE.PlaneGeometry(barThickness, barLen).rotateX(-Math.PI / 2),
    frameMat,
  );
  leftBar.position.set(-half, 0.002, 0);
  group.add(leftBar);

  const rightBar = new THREE.Mesh(
    new THREE.PlaneGeometry(barThickness, barLen).rotateX(-Math.PI / 2),
    frameMat,
  );
  rightBar.position.set(half, 0.002, 0);
  group.add(rightBar);

  // Center ring on the QR surface
  const centerRing = new THREE.Mesh(
    new THREE.RingGeometry(0.016, 0.022, 32).rotateX(-Math.PI / 2),
    accentMat,
  );
  centerRing.position.set(0, 0.003, 0);
  group.add(centerRing);

  // Vertical stem + elevated spawn-point target ring at +AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0015, 0.0015, AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS, 8),
    accentMat,
  );
  stem.position.set(0, AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS * 0.5, 0);
  group.add(stem);

  const spawnTargetRing = new THREE.Mesh(
    new THREE.RingGeometry(0.024, 0.03, 32).rotateX(-Math.PI / 2),
    frameMat,
  );
  spawnTargetRing.position.set(0, AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS, 0);
  group.add(spawnTargetRing);

  return {
    group,
    updatePulse(elapsedSeconds: number) {
      const scale = 1 + Math.sin(elapsedSeconds * 4.5) * 0.08;
      spawnTargetRing.scale.set(scale, 1, scale);
      centerRing.scale.set(scale, 1, scale);
    },
  };
}
