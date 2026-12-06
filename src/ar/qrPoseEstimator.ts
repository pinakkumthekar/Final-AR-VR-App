import * as THREE from 'three';

export interface QRCornerPoints {
  topLeftCorner: { x: number; y: number };
  topRightCorner: { x: number; y: number };
  bottomRightCorner: { x: number; y: number };
  bottomLeftCorner: { x: number; y: number };
}

export interface QRPoseEstimate {
  worldPosition: THREE.Vector3;
  worldYawRad: number;
  distanceMeters: number;
  reprojectionError: number;
}

const _camMatrix = new THREE.Matrix4();
const _markerCamMatrix = new THREE.Matrix4();
const _markerWorldMatrix = new THREE.Matrix4();
const _r1 = new THREE.Vector3();
const _r2 = new THREE.Vector3();
const _r3 = new THREE.Vector3();
const _tCam = new THREE.Vector3();
const _forwardVec = new THREE.Vector3();

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solve8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = row;
      }
    }

    if (maxVal < 1e-10) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Estimates the 3D physical position and horizontal orientation of a printed square QR code
 * (excluding white border) in WebXR world space from its 4 detected corners and calibrated
 * WebXR camera intrinsics.
 */
export function estimateQRMarkerPose(
  location: QRCornerPoints,
  imageWidth: number,
  imageHeight: number,
  projectionMatrix: Float32Array,
  viewTransformMatrix: Float32Array,
  markerSizeMeters: number,
): QRPoseEstimate | null {
  if (imageWidth <= 0 || imageHeight <= 0 || markerSizeMeters <= 0) {
    return null;
  }

  const p00 = projectionMatrix[0];
  const p11 = projectionMatrix[5];
  const p02 = projectionMatrix[8];
  const p12 = projectionMatrix[9];

  if (p00 <= 0.1 || p11 <= 0.1) {
    return null;
  }

  // Focal length in camera image pixels (handles cover-cropped viewport aspect cleanly)
  const fCam = Math.min(p00 * (imageWidth * 0.5), p11 * (imageHeight * 0.5));
  if (fCam < 10) return null;

  const cx = imageWidth * 0.5;
  const cy = imageHeight * 0.5;
  const offU = p02 / p00;
  const offV = p12 / p11;

  const toNorm = (pt: { x: number; y: number }): [number, number] => [
    (pt.x - cx) / fCam + offU,
    (cy - pt.y) / fCam + offV,
  ];

  const half = markerSizeMeters * 0.5;
  // Marker-local 3D planar coordinates (Z_m = 0, +Y_m points top-ward on printed QR)
  const modelPts: Array<[number, number]> = [
    [-half, half], // topLeftCorner
    [half, half], // topRightCorner
    [half, -half], // bottomRightCorner
    [-half, -half], // bottomLeftCorner
  ];

  const imgPts: Array<[number, number]> = [
    toNorm(location.topLeftCorner),
    toNorm(location.topRightCorner),
    toNorm(location.bottomRightCorner),
    toNorm(location.bottomLeftCorner),
  ];

  // Build 8x8 homography linear system with h33 = 1
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const [X, Y] = modelPts[i];
    const [u, v] = imgPts[i];
    A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y]);
    b.push(u);
    A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y]);
    b.push(v);
  }

  const h = solve8x8(A, b);
  if (!h) return null;

  // Homography columns H = [c1 c2 c3] mapping (X, Y, 1) -> (X_c, Y_c, -Z_c)
  const c1x = h[0];
  const c1y = h[3];
  const c1z = h[6];

  const c2x = h[1];
  const c2y = h[4];
  const c2z = h[7];

  const c3x = h[2];
  const c3y = h[5];
  const c3z = 1;

  const norm1 = Math.hypot(c1x, c1y, c1z);
  const norm2 = Math.hypot(c2x, c2y, c2z);
  if (norm1 < 1e-6 || norm2 < 1e-6) return null;

  const scale = 1 / Math.sqrt(norm1 * norm2);

  // Convert from (X_c, Y_c, +Z_fwd) to Three.js right-handed camera space (X_c, Y_c, -Z_fwd)
  _tCam.set(c3x * scale, c3y * scale, -c3z * scale);
  const distanceMeters = _tCam.length();
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0.12 || distanceMeters > 4.5) {
    return null;
  }

  _r1.set(c1x * scale, c1y * scale, -c1z * scale);
  _r2.set(c2x * scale, c2y * scale, -c2z * scale);

  // Orthonormalize rotation basis
  if (_r1.lengthSq() < 1e-8 || _r2.lengthSq() < 1e-8) return null;
  _r1.normalize();
  _r3.crossVectors(_r1, _r2);
  if (_r3.lengthSq() < 1e-8) return null;
  _r3.normalize();
  _r2.crossVectors(_r3, _r1).normalize();

  // Compute normalized reprojection error to reject noisy/degenerate frames
  let totalErr = 0;
  for (let i = 0; i < 4; i++) {
    const [X, Y] = modelPts[i];
    const px = _r1.x * X + _r2.x * Y + _tCam.x;
    const py = _r1.y * X + _r2.y * Y + _tCam.y;
    const pz = _r1.z * X + _r2.z * Y + _tCam.z;
    if (pz >= -0.05) return null;
    const predU = px / -pz;
    const predV = py / -pz;
    totalErr += Math.hypot(predU - imgPts[i][0], predV - imgPts[i][1]);
  }
  const reprojectionError = totalErr * 0.25;
  if (reprojectionError > 0.08) {
    return null;
  }

  // Build marker-to-camera matrix & transform into WebXR world space
  _markerCamMatrix.makeBasis(_r1, _r2, _r3);
  _markerCamMatrix.setPosition(_tCam);

  _camMatrix.fromArray(viewTransformMatrix);
  _markerWorldMatrix.multiplyMatrices(_camMatrix, _markerCamMatrix);

  const worldPosition = new THREE.Vector3().setFromMatrixPosition(_markerWorldMatrix);

  // Marker +Y_m (top direction of printed QR) in world space gives horizontal aircraft heading
  _forwardVec.set(0, 1, 0).transformDirection(_markerWorldMatrix);
  _forwardVec.y = 0;

  let worldYawRad = 0;
  if (_forwardVec.lengthSq() > 1e-4) {
    _forwardVec.normalize();
    // Aircraft nose points along local -Z, so align -Z with _forwardVec
    worldYawRad = Math.atan2(-_forwardVec.x, -_forwardVec.z);
  }

  return {
    worldPosition,
    worldYawRad,
    distanceMeters,
    reprojectionError,
  };
}
