import * as THREE from 'three';

const _muzzleWorldPos = new THREE.Vector3();
const _muzzleWorldQuat = new THREE.Quaternion();
const _forwardWorld = new THREE.Vector3();
const _parentInvMatrix = new THREE.Matrix4();
const _localPos = new THREE.Vector3();
const _localDir = new THREE.Vector3();
const _baseForward = new THREE.Vector3(0, 0, -1);

function createRedGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      2,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0, 'rgba(255, 245, 245, 1.0)');
    grad.addColorStop(0.18, 'rgba(255, 70, 85, 0.95)');
    grad.addColorStop(0.45, 'rgba(255, 20, 40, 0.45)');
    grad.addColorStop(1, 'rgba(255, 0, 25, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTrailFadeTexture(): THREE.CanvasTexture {
  const w = 32;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, 'rgba(255, 40, 55, 0.0)');
    grad.addColorStop(0.25, 'rgba(255, 45, 60, 0.85)');
    grad.addColorStop(0.7, 'rgba(255, 20, 35, 0.35)');
    grad.addColorStop(1.0, 'rgba(255, 0, 20, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface ActiveProjectile {
  group: THREE.Group;
  direction: THREE.Vector3;
  speed: number;
  age: number;
  maxAge: number;
  coreMat: THREE.MeshBasicMaterial;
  outerMat: THREE.MeshBasicMaterial;
  trailMat: THREE.MeshBasicMaterial;
  haloMat: THREE.SpriteMaterial;
}

/**
 * Reusable red laser projectile asset & independent flight manager.
 * Each fired projectile is detached from the spaceship and travels along the
 * cannon's world forward vector at the moment of firing.
 */
export class LaserProjectileManager {
  private glowTexture: THREE.CanvasTexture;
  private trailTexture: THREE.CanvasTexture;
  private coreGeometry: THREE.BufferGeometry;
  private outerGeometry: THREE.BufferGeometry;
  private trailGeometry: THREE.BufferGeometry;
  private activeProjectiles: ActiveProjectile[] = [];

  constructor() {
    this.glowTexture = createRedGlowSpriteTexture();
    this.trailTexture = createTrailFadeTexture();

    // White-hot inner bolt core with tapered pointed nose along -Z
    const corePts = [
      new THREE.Vector2(0.0001, 0.036), // front tip (+Y before rotateX(-PI/2) => -Z)
      new THREE.Vector2(0.0022, 0.024),
      new THREE.Vector2(0.0024, -0.022),
      new THREE.Vector2(0.0008, -0.036),
      new THREE.Vector2(0.0001, -0.038),
    ];
    this.coreGeometry = new THREE.LatheGeometry(corePts, 12);
    this.coreGeometry.rotateX(-Math.PI / 2);

    // Intense red outer energy sheath
    const outerPts = [
      new THREE.Vector2(0.0001, 0.044),
      new THREE.Vector2(0.0052, 0.024),
      new THREE.Vector2(0.0056, -0.022),
      new THREE.Vector2(0.0022, -0.042),
      new THREE.Vector2(0.0001, -0.045),
    ];
    this.outerGeometry = new THREE.LatheGeometry(outerPts, 14);
    this.outerGeometry.rotateX(-Math.PI / 2);

    // Short red energy trail extending behind (+Z)
    this.trailGeometry = new THREE.ConeGeometry(0.0055, 0.085, 12, 1, true);
    this.trailGeometry.rotateX(Math.PI / 2);
    this.trailGeometry.translate(0, 0, 0.055);
  }

  public fireFromMuzzle(
    muzzleObject: THREE.Object3D,
    targetParent: THREE.Object3D,
    speed = 3.2,
    maxAge = 1.4,
    scaleMultiplier = 1.0,
  ): void {
    muzzleObject.updateWorldMatrix(true, false);
    targetParent.updateWorldMatrix(true, false);

    muzzleObject.getWorldPosition(_muzzleWorldPos);
    muzzleObject.getWorldQuaternion(_muzzleWorldQuat);

    _forwardWorld.copy(_baseForward).applyQuaternion(_muzzleWorldQuat).normalize();

    _parentInvMatrix.copy(targetParent.matrixWorld).invert();
    _localPos.copy(_muzzleWorldPos).applyMatrix4(_parentInvMatrix);
    _localDir
      .copy(_forwardWorld)
      .transformDirection(_parentInvMatrix)
      .normalize();

    const group = new THREE.Group();
    group.name = 'RedLaserProjectile';
    group.position.copy(_localPos);
    group.scale.setScalar(scaleMultiplier);

    // Align projectile -Z with _localDir
    const q = new THREE.Quaternion().setFromUnitVectors(_baseForward, _localDir);
    group.quaternion.copy(q);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfff0f0,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(this.coreGeometry, coreMat);
    coreMesh.name = 'LaserCore';
    group.add(coreMesh);

    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff1e2d,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerMesh = new THREE.Mesh(this.outerGeometry, outerMat);
    outerMesh.name = 'LaserOuterGlow';
    group.add(outerMesh);

    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xff2438,
      map: this.trailTexture,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const trailMesh = new THREE.Mesh(this.trailGeometry, trailMat);
    trailMesh.name = 'LaserTrail';
    group.add(trailMesh);

    const haloMat = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color: 0xff3b4d,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(0.042, 0.042, 1);
    halo.name = 'LaserHalo';
    group.add(halo);

    targetParent.add(group);

    this.activeProjectiles.push({
      group,
      direction: _localDir.clone(),
      speed,
      age: 0,
      maxAge,
      coreMat,
      outerMat,
      trailMat,
      haloMat,
    });
  }

  public update(delta: number): void {
    for (let i = this.activeProjectiles.length - 1; i >= 0; i--) {
      const p = this.activeProjectiles[i];
      p.age += delta;
      p.group.position.addScaledVector(p.direction, p.speed * delta);

      const fade =
        p.age > p.maxAge * 0.72
          ? Math.max(0, 1 - (p.age - p.maxAge * 0.72) / (p.maxAge * 0.28))
          : 1;

      p.coreMat.opacity = fade;
      p.outerMat.opacity = 0.85 * fade;
      p.trailMat.opacity = 0.72 * fade;
      p.haloMat.opacity = 0.85 * fade;

      if (p.age >= p.maxAge) {
        this.removeProjectileAt(i);
      }
    }
  }

  public clear(): void {
    for (let i = this.activeProjectiles.length - 1; i >= 0; i--) {
      this.removeProjectileAt(i);
    }
  }

  private removeProjectileAt(index: number): void {
    const p = this.activeProjectiles[index];
    p.group.parent?.remove(p.group);
    p.coreMat.dispose();
    p.outerMat.dispose();
    p.trailMat.dispose();
    p.haloMat.dispose();
    this.activeProjectiles.splice(index, 1);
  }

  public dispose(): void {
    this.clear();
    this.coreGeometry.dispose();
    this.outerGeometry.dispose();
    this.trailGeometry.dispose();
    this.glowTexture.dispose();
    this.trailTexture.dispose();
  }
}
