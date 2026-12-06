import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Swap this URL with any hosted .glb file path later (e.g. '/models/brickship.glb').
 * When null, BrickShip generates the full hierarchical LEGO spaceship, exports it as
 * an in-memory binary GLB via GLTFExporter, and loads it via GLTFLoader.
 */
export const CUSTOM_SPACESHIP_GLB_URL: string | null = null;

// Authentic LEGO brick unit grid (in pre-normalization build units)
const P = 0.016; // 1 stud pitch
const H = 0.0064; // 1 plate height (3H = 1 standard brick = 0.0192)
const SEAM = 0.00035; // micro-seam between adjacent LEGO bricks
const STUD_R = 0.0049;
const STUD_H = 0.0033;

const TARGET_WINGSPAN_METERS = 0.30;

interface ExhaustParticlesRig {
  points: THREE.Points;
  velocities: Float32Array;
  lifetimes: Float32Array;
  maxLifetime: number;
  material: THREE.PointsMaterial;
}

export interface ExhaustAssembly {
  group: THREE.Object3D;
  coreCone: THREE.Mesh;
  midCone: THREE.Mesh;
  outerCone: THREE.Mesh;
  coreMat: THREE.ShaderMaterial;
  midMat: THREE.ShaderMaterial;
  outerMat: THREE.ShaderMaterial;
  shockRings: THREE.Mesh[];
  bloomSprite: THREE.Sprite;
  particles: ExhaustParticlesRig;
}

export interface LoadedSpaceshipAsset {
  /** Root container whose (0,0,0) pivot is strictly centered on the spaceship body. */
  root: THREE.Group;
  /** Vertical offset (m) from body-centered pivot (0,0,0) down to extended landing gear feet. */
  groundRestOffsetY: number;
  boundingHeight: number;
  engineCores: THREE.Mesh[];
  exhaustAssemblies: ExhaustAssembly[];
  cannonBarrelGroup: THREE.Object3D | null;
  cannonMuzzleAnchor: THREE.Object3D | null;
  cannonEmitterMesh: THREE.Mesh | null;
  cannonGlowSprite: THREE.Sprite | null;
  frontLandingLegPivot: THREE.Object3D | null;
  leftRearLandingLegPivot: THREE.Object3D | null;
  rightRearLandingLegPivot: THREE.Object3D | null;
  landingShadowDisc: THREE.Mesh;
  /** Sets landing gear deployment: 1 = extended (landed), 0 = retracted (flight). */
  setLandingGearDeployment: (deploy: number) => void;
  /** Updates engine glow, dynamic thruster plumes, animated particles, and laser glow. */
  updateEffects: (
    delta: number,
    elapsed: number,
    enginePower: number,
    laserFlashIntensity: number,
    engineGlow?: number,
    forwardThrust?: number,
  ) => void;
  dispose: () => void;
}

function createBrickBox(
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  name: string,
  x: number,
  y: number,
  z: number,
  withSeam = true,
): THREE.Mesh {
  const inset = withSeam ? SEAM : 0;
  const geo = new THREE.BoxGeometry(
    Math.max(0.001, w - inset),
    Math.max(0.001, h - inset * 0.5),
    Math.max(0.001, d - inset),
  );
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  return mesh;
}

function createFlatExtrudedPlate(
  shapePts: Array<[number, number]>,
  thickness: number,
  material: THREE.Material,
  name: string,
  yBottom: number,
  mirrorSide: -1 | 1 = 1,
): THREE.Mesh {
  const ordered =
    mirrorSide < 0 ? [...shapePts].reverse() : [...shapePts];
  const shape = new THREE.Shape();
  ordered.forEach(([sx, sy], idx) => {
    const wx = sx * mirrorSide;
    if (idx === 0) shape.moveTo(wx, sy);
    else shape.lineTo(wx, sy);
  });
  shape.closePath();

  const bevel = 0.00045;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, thickness - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  });
  // Map shape (x, y) -> (x, -z) and extrude depth -> +y
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yBottom + bevel, 0);

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  return mesh;
}

function buildMergedStuds(
  positions: Array<[number, number, number]>,
  material: THREE.Material,
  name: string,
): THREE.Mesh | null {
  if (positions.length === 0) return null;
  const geometries: THREE.BufferGeometry[] = [];
  for (const [x, y, z] of positions) {
    const cyl = new THREE.CylinderGeometry(STUD_R, STUD_R, STUD_H, 14);
    cyl.translate(x, y + STUD_H * 0.5, z);
    geometries.push(cyl);
  }
  const merged = mergeGeometries(geometries, false);
  for (const g of geometries) g.dispose();
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = name;
  return mesh;
}

function addSymmetricStudPair(
  list: Array<[number, number, number]>,
  absX: number,
  y: number,
  z: number,
) {
  if (Math.abs(absX) < 1e-5) {
    list.push([0, y, z]);
  } else {
    list.push([-absX, y, z], [absX, y, z]);
  }
}

function createSoftGlowTexture(
  innerRgba: string,
  midRgba: string,
  outerRgba: string,
): THREE.CanvasTexture {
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
    grad.addColorStop(0, innerRgba);
    grad.addColorStop(0.35, midRgba);
    grad.addColorStop(1, outerRgba);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Constructs the complete symmetrical LEGO futuristic fighter spaceship
 * following the canonical hierarchy:
 * Spaceship -> CentralBody, Nose, Cockpit, LeftWing, RightWing,
 * LeftEngine, RightEngine, LeftEngineExhaust, RightEngineExhaust,
 * TopLaserCannon, LandingGear, TailStabiliser.
 */
export function buildProceduralBrickSpaceship(): THREE.Group {
  const spaceship = new THREE.Group();
  spaceship.name = 'Spaceship';

  // Physical LEGO ABS & metal materials (varied roughness & metalness)
  const whiteAbs = new THREE.MeshStandardMaterial({
    color: 0xf4f6fa,
    roughness: 0.28,
    metalness: 0.04,
  });

  const lavenderAbs = new THREE.MeshStandardMaterial({
    color: 0xc9b8f5,
    roughness: 0.30,
    metalness: 0.04,
  });

  const purpleAbs = new THREE.MeshStandardMaterial({
    color: 0x4c1d95,
    roughness: 0.36,
    metalness: 0.06,
  });

  const navyAbs = new THREE.MeshStandardMaterial({
    color: 0x16224a,
    roughness: 0.42,
    metalness: 0.08,
  });

  const orangeAbs = new THREE.MeshStandardMaterial({
    color: 0xff621a,
    roughness: 0.26,
    metalness: 0.05,
  });

  const technicDark = new THREE.MeshStandardMaterial({
    color: 0x2a3346,
    roughness: 0.32,
    metalness: 0.65,
  });

  const canopyGlass = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    roughness: 0.08,
    metalness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
  });

  const cyanLightMat = new THREE.MeshStandardMaterial({
    color: 0x67e8f9,
    emissive: new THREE.Color(0x06b6d4),
    emissiveIntensity: 1.5,
    roughness: 0.15,
    metalness: 0.05,
  });

  const engineCoreMatBase = new THREE.MeshStandardMaterial({
    color: 0x67e8f9,
    emissive: new THREE.Color(0x22d3ee),
    emissiveIntensity: 0.5,
    roughness: 0.16,
    metalness: 0.1,
  });

  const redEmitterMat = new THREE.MeshStandardMaterial({
    color: 0xff2a3a,
    emissive: new THREE.Color(0xff0019),
    emissiveIntensity: 1.1,
    roughness: 0.14,
    metalness: 0.1,
  });

  // =========================================================================
  // 1. CENTRAL BODY (centered at x = 0, z ~ 0, y ~ 0)
  // =========================================================================
  const centralBody = new THREE.Group();
  centralBody.name = 'CentralBody';
  spaceship.add(centralBody);

  // Lower navy keel plate (-3H to -2H)
  centralBody.add(
    createBrickBox(4 * P, 1 * H, 8 * P, navyAbs, 'BellyKeelPlate', 0, -2.5 * H, 1.0 * P),
  );
  // Rear underside deep purple structural block (-3H to -1H)
  centralBody.add(
    createBrickBox(
      4 * P,
      2 * H,
      2.5 * P,
      purpleAbs,
      'BellyRearBlock',
      0,
      -2 * H,
      4.5 * P,
    ),
  );
  // Deep purple lower fuselage core (-2H to 0)
  centralBody.add(
    createBrickBox(6 * P, 2 * H, 7.5 * P, purpleAbs, 'BellyHullCore', 0, -1 * H, 0.8 * P),
  );

  // Symmetrical navy underside chine strips (-2H to -1H)
  for (const side of [-1, 1] as const) {
    centralBody.add(
      createBrickBox(
        1 * P,
        1 * H,
        6 * P,
        navyAbs,
        side < 0 ? 'BellyChineL' : 'BellyChineR',
        side * 3.5 * P,
        -1.5 * H,
        1.2 * P,
      ),
    );
  }

  // Main white central chassis deck (0 to +2H)
  centralBody.add(
    createBrickBox(6 * P, 2 * H, 8.5 * P, whiteAbs, 'MainHullDeck', 0, 1 * H, 1.2 * P),
  );

  // Side white & light lavender fuselage fairings (strictly mirrored)
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? 'L' : 'R';
    // White side shoulder brick (0 to +2H)
    centralBody.add(
      createBrickBox(
        1 * P,
        2 * H,
        6.5 * P,
        whiteAbs,
        `HullShoulder${s}`,
        side * 3.5 * P,
        1 * H,
        1.5 * P,
      ),
    );
    // Light lavender intake cheek cowling (+2H to +3.5H) flanking cockpit & rear spine
    centralBody.add(
      createBrickBox(
        1.4 * P,
        1.5 * H,
        6.2 * P,
        lavenderAbs,
        `IntakeCowling${s}`,
        side * 2.2 * P,
        2.75 * H,
        1.6 * P,
      ),
    );
    // Bright orange symmetrical forward intake accent tile
    centralBody.add(
      createBrickBox(
        0.9 * P,
        0.8 * H,
        1.6 * P,
        orangeAbs,
        `IntakeOrangeAccent${s}`,
        side * 2.2 * P,
        3.9 * H,
        -0.4 * P,
      ),
    );
    // Deep purple rear cheek fairing leading to engine housing
    centralBody.add(
      createBrickBox(
        1.2 * P,
        1.4 * H,
        2.2 * P,
        purpleAbs,
        `RearShoulderTrim${s}`,
        side * 3.2 * P,
        2.2 * H,
        3.6 * P,
      ),
    );
  }

  // Rear dorsal upper deck (+2H to +4H) behind cockpit supporting cannon & tail
  centralBody.add(
    createBrickBox(
      3 * P,
      2 * H,
      4.4 * P,
      whiteAbs,
      'RearDorsalDeck',
      0,
      3 * H,
      3.5 * P,
    ),
  );
  // Light lavender dorsal plate on top of RearDorsalDeck (+4H to +4.8H)
  centralBody.add(
    createBrickBox(
      2.2 * P,
      0.8 * H,
      3.8 * P,
      lavenderAbs,
      'RearDorsalPlate',
      0,
      4.4 * H,
      3.5 * P,
    ),
  );

  // CentralBody LEGO studs (symmetric pairs)
  const bodyWhiteStuds: Array<[number, number, number]> = [];
  for (const z of [-1.5 * P, -0.5 * P, 0.5 * P, 1.5 * P, 2.5 * P, 3.5 * P, 4.5 * P]) {
    addSymmetricStudPair(bodyWhiteStuds, 3.5 * P, 2 * H, z);
  }
  const bodyLavenderStuds: Array<[number, number, number]> = [];
  for (const z of [0.8 * P, 1.8 * P, 2.8 * P, 3.8 * P]) {
    addSymmetricStudPair(bodyLavenderStuds, 2.2 * P, 3.5 * H, z);
  }
  const bodyWhiteMesh = buildMergedStuds(bodyWhiteStuds, whiteAbs, 'CentralBodyStudsWhite');
  if (bodyWhiteMesh) centralBody.add(bodyWhiteMesh);
  const bodyLavMesh = buildMergedStuds(bodyLavenderStuds, lavenderAbs, 'CentralBodyStudsLavender');
  if (bodyLavMesh) centralBody.add(bodyLavMesh);

  // =========================================================================
  // 2. NOSE (pointed front nose centered at x = 0, extending toward -Z)
  // =========================================================================
  const nose = new THREE.Group();
  nose.name = 'Nose';
  spaceship.add(nose);

  // Lower navy & deep purple tapered chin wedge (-2H to 0)
  const noseChinPts: Array<[number, number]> = [
    [2.6 * P, 3.0 * P], // z = -3.0P
    [1.6 * P, 6.8 * P], // z = -6.8P
    [0.7 * P, 9.2 * P], // z = -9.2P
    [-0.7 * P, 9.2 * P],
    [-1.6 * P, 6.8 * P],
    [-2.6 * P, 3.0 * P],
  ];
  nose.add(
    createFlatExtrudedPlate(
      noseChinPts,
      1.6 * H,
      purpleAbs,
      'NoseUndersideWedge',
      -1.8 * H,
      1,
    ),
  );

  // Primary white pointed nose deck (0 to +2H)
  const noseMainPts: Array<[number, number]> = [
    [2.8 * P, 2.8 * P],
    [1.8 * P, 6.8 * P],
    [0.75 * P, 9.8 * P],
    [-0.75 * P, 9.8 * P],
    [-1.8 * P, 6.8 * P],
    [-2.8 * P, 2.8 * P],
  ];
  nose.add(
    createFlatExtrudedPlate(noseMainPts, 2 * H, whiteAbs, 'NoseMainWedge', 0, 1),
  );

  // Upper stepped white & lavender center nose ridge (+2H to +3H)
  const noseTopPts: Array<[number, number]> = [
    [1.4 * P, 3.4 * P],
    [0.9 * P, 7.0 * P],
    [0.45 * P, 8.8 * P],
    [-0.45 * P, 8.8 * P],
    [-0.9 * P, 7.0 * P],
    [-1.4 * P, 3.4 * P],
  ];
  nose.add(
    createFlatExtrudedPlate(
      noseTopPts,
      1.1 * H,
      whiteAbs,
      'NoseUpperSlope',
      2 * H,
      1,
    ),
  );

  // Light lavender nose center tile accent + pointed white LEGO tip cap
  nose.add(
    createBrickBox(
      1 * P,
      0.7 * H,
      2.2 * P,
      lavenderAbs,
      'NoseCenterLavenderTile',
      0,
      3.45 * H,
      -5.4 * P,
    ),
  );
  nose.add(
    createBrickBox(
      1.1 * P,
      1.2 * H,
      1.2 * P,
      whiteAbs,
      'NosePointedTip',
      0,
      1.0 * H,
      -10.1 * P,
    ),
  );
  // Small symmetrical orange front nose trim bricks
  for (const side of [-1, 1] as const) {
    nose.add(
      createBrickBox(
        0.75 * P,
        0.8 * H,
        1.5 * P,
        orangeAbs,
        side < 0 ? 'NoseAccentL' : 'NoseAccentR',
        side * 1.45 * P,
        2.35 * H,
        -5.6 * P,
      ),
    );
  }

  // Two small cyan front lights beneath the nose (strictly symmetrical)
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? 'L' : 'R';
    // Dark navy headlight housing
    nose.add(
      createBrickBox(
        0.75 * P,
        0.85 * H,
        0.7 * P,
        navyAbs,
        `NoseLightHousing${s}`,
        side * 1.05 * P,
        -0.75 * H,
        -6.9 * P,
      ),
    );
    // Glowing cyan 1x1 lens stud facing forward (-Z)
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0046, 0.0046, 0.004, 14),
      cyanLightMat,
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.set(side * 1.05 * P, -0.75 * H, -7.28 * P);
    lens.name = `NoseFrontLight${s}`;
    nose.add(lens);
  }

  // Nose studs
  const noseStuds: Array<[number, number, number]> = [];
  for (const z of [-4.2 * P, -5.2 * P, -6.2 * P, -7.2 * P]) {
    addSymmetricStudPair(noseStuds, 0.5 * P, 3.1 * H, z);
  }
  noseStuds.push([0, 3.1 * H, -8.1 * P]);
  noseStuds.push([0, 1.6 * H, -10.1 * P]);
  const noseStudsMesh = buildMergedStuds(noseStuds, whiteAbs, 'NoseStudsWhite');
  if (noseStudsMesh) nose.add(noseStudsMesh);

  // =========================================================================
  // 3. COCKPIT (centered strictly at x = 0, dark blue interior + cyan curved canopy)
  // =========================================================================
  const cockpit = new THREE.Group();
  cockpit.name = 'Cockpit';
  spaceship.add(cockpit);

  // Dark blue cockpit tub & coaming rim
  cockpit.add(
    createBrickBox(
      2.7 * P,
      0.8 * H,
      4.8 * P,
      navyAbs,
      'CockpitFloor',
      0,
      2.2 * H,
      -1.1 * P,
    ),
  );
  for (const side of [-1, 1] as const) {
    cockpit.add(
      createBrickBox(
        0.4 * P,
        1.1 * H,
        4.6 * P,
        navyAbs,
        side < 0 ? 'CockpitWallL' : 'CockpitWallR',
        side * 1.15 * P,
        3.0 * H,
        -1.1 * P,
      ),
    );
  }
  // Pilot seat (dark navy cushion + deep purple headrest + orange control yoke)
  cockpit.add(
    createBrickBox(
      1.2 * P,
      0.9 * H,
      1.2 * P,
      navyAbs,
      'PilotSeatBase',
      0,
      2.9 * H,
      -0.6 * P,
    ),
  );
  cockpit.add(
    createBrickBox(
      1.1 * P,
      2.0 * H,
      0.55 * P,
      purpleAbs,
      'PilotSeatBack',
      0,
      3.8 * H,
      0.15 * P,
    ),
  );
  cockpit.add(
    createBrickBox(
      1.2 * P,
      1.1 * H,
      0.8 * P,
      navyAbs,
      'CockpitConsole',
      0,
      3.1 * H,
      -2.4 * P,
    ),
  );
  cockpit.add(
    createBrickBox(
      0.5 * P,
      0.4 * H,
      0.3 * P,
      cyanLightMat,
      'CockpitInstrumentDisplay',
      0,
      3.75 * H,
      -2.3 * P,
    ),
  );

  // Curved transparent cyan-blue LEGO canopy (2D side profile extruded symmetrically across X)
  const canopyProfile = new THREE.Shape();
  canopyProfile.moveTo(-2.6 * P, 0); // rear bottom (will become +Z after rotateY)
  canopyProfile.lineTo(2.4 * P, 0); // front bottom (-Z)
  canopyProfile.quadraticCurveTo(2.0 * P, 2.2 * H, 0.7 * P, 3.8 * H);
  canopyProfile.quadraticCurveTo(-0.8 * P, 4.3 * H, -2.2 * P, 2.7 * H);
  canopyProfile.lineTo(-2.6 * P, 0);
  canopyProfile.closePath();

  const canopyWidth = 2.5 * P;
  const canopyGeo = new THREE.ExtrudeGeometry(canopyProfile, {
    depth: canopyWidth,
    bevelEnabled: true,
    bevelThickness: 0.0022,
    bevelSize: 0.0018,
    bevelSegments: 3,
    curveSegments: 16,
  });
  // Rotate so shape +X becomes -Z (forward) and depth centers on X = 0
  canopyGeo.rotateY(Math.PI / 2);
  canopyGeo.translate(-canopyWidth * 0.5, 2.8 * H, -1.0 * P);
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyGlass);
  canopyMesh.name = 'CockpitCanopy';
  cockpit.add(canopyMesh);

  // Canopy rear navy/purple hinge frame
  cockpit.add(
    createBrickBox(
      2.65 * P,
      1.0 * H,
      0.8 * P,
      purpleAbs,
      'CockpitRearFrame',
      0,
      3.3 * H,
      1.45 * P,
    ),
  );

  // =========================================================================
  // 4. LEFT WING & RIGHT WING (100% mirrored around X = 0)
  // =========================================================================
  for (const side of [-1, 1] as const) {
    const wing = new THREE.Group();
    wing.name = side < 0 ? 'LeftWing' : 'RightWing';
    spaceship.add(wing);

    const s = side < 0 ? 'L' : 'R';

    // Layer 1 (underside): Deep purple & navy structural wing plate (-1H to 0)
    const underWingPts: Array<[number, number]> = [
      [3.0 * P, 0.6 * P],
      [7.6 * P, -3.2 * P],
      [7.6 * P, -4.8 * P],
      [3.0 * P, -4.5 * P],
    ];
    wing.add(
      createFlatExtrudedPlate(
        underWingPts,
        1.0 * H,
        purpleAbs,
        `WingUnderSpar${s}`,
        -1.0 * H,
        side,
      ),
    );

    // Layer 2 (main wing): Broad white LEGO delta plate (0 to +1H)
    const mainWingPts: Array<[number, number]> = [
      [3.0 * P, 1.4 * P],
      [8.6 * P, -2.6 * P],
      [8.6 * P, -5.4 * P],
      [3.0 * P, -4.8 * P],
    ];
    wing.add(
      createFlatExtrudedPlate(
        mainWingPts,
        1.1 * H,
        whiteAbs,
        `WingMainPlate${s}`,
        0,
        side,
      ),
    );

    // Layer 3 (upper mid-wing): Light lavender LEGO plate (+1H to +2H)
    const midWingPts: Array<[number, number]> = [
      [3.0 * P, 0.6 * P],
      [6.8 * P, -2.2 * P],
      [6.8 * P, -4.4 * P],
      [3.0 * P, -4.2 * P],
    ];
    wing.add(
      createFlatExtrudedPlate(
        midWingPts,
        1.0 * H,
        lavenderAbs,
        `WingLavenderLayer${s}`,
        1.0 * H,
        side,
      ),
    );

    // Leading-edge bright orange LEGO wedge strip along front wing sweep (+1H to +2H)
    const leadingEdgeOrangePts: Array<[number, number]> = [
      [4.2 * P, 1.0 * P],
      [8.5 * P, -2.2 * P],
      [8.5 * P, -3.4 * P],
      [4.2 * P, -0.2 * P],
    ];
    wing.add(
      createFlatExtrudedPlate(
        leadingEdgeOrangePts,
        1.05 * H,
        orangeAbs,
        `WingLeadingOrange${s}`,
        1.0 * H,
        side,
      ),
    );

    // Outer wingtip bright orange LEGO brick + stepped winglet fin
    wing.add(
      createBrickBox(
        1.05 * P,
        1.3 * H,
        3.2 * P,
        orangeAbs,
        `WingTipBlock${s}`,
        side * 9.05 * P,
        0.65 * H,
        3.9 * P,
      ),
    );
    // Vertical angled wingtip stabiliser tile (bright orange + white cap, zero cannons!)
    wing.add(
      createBrickBox(
        0.65 * P,
        1.6 * H,
        2.1 * P,
        orangeAbs,
        `WingTipFin${s}`,
        side * 9.2 * P,
        2.1 * H,
        4.35 * P,
      ),
    );
    wing.add(
      createBrickBox(
        0.65 * P,
        0.7 * H,
        1.3 * P,
        whiteAbs,
        `WingTipCap${s}`,
        side * 9.2 * P,
        3.25 * H,
        4.65 * P,
      ),
    );

    // Consistent LEGO stud grid on wing surfaces (strictly mirrored)
    const wingWhiteStuds: Array<[number, number, number]> = [];
    const wingLavStuds: Array<[number, number, number]> = [];
    const wingOrangeStuds: Array<[number, number, number]> = [];

    // Lavender mid-wing studs (+2.0H)
    for (const [ax, az] of [
      [4.0 * P, 1.0 * P],
      [4.0 * P, 2.0 * P],
      [4.0 * P, 3.0 * P],
      [5.0 * P, 1.5 * P],
      [5.0 * P, 2.5 * P],
      [5.0 * P, 3.5 * P],
      [6.0 * P, 2.5 * P],
      [6.0 * P, 3.5 * P],
    ]) {
      wingLavStuds.push([side * ax, 2.0 * H, az]);
    }

    // White outer wing plate studs (+1.1H)
    for (const [ax, az] of [
      [7.4 * P, 3.5 * P],
      [7.4 * P, 4.5 * P],
      [8.2 * P, 3.8 * P],
      [8.2 * P, 4.8 * P],
    ]) {
      wingWhiteStuds.push([side * ax, 1.1 * H, az]);
    }

    // Orange leading edge & wingtip studs
    for (const [ax, az] of [
      [5.0 * P, 0.2 * P],
      [6.0 * P, 0.9 * P],
      [7.0 * P, 1.7 * P],
      [8.0 * P, 2.4 * P],
    ]) {
      wingOrangeStuds.push([side * ax, 2.05 * H, az]);
    }
    wingOrangeStuds.push([side * 9.05 * P, 1.3 * H, 2.9 * P]);
    wingWhiteStuds.push([side * 9.2 * P, 3.6 * H, 4.65 * P]);

    const wStudMesh = buildMergedStuds(wingWhiteStuds, whiteAbs, `WingStudsWhite${s}`);
    if (wStudMesh) wing.add(wStudMesh);
    const lStudMesh = buildMergedStuds(wingLavStuds, lavenderAbs, `WingStudsLav${s}`);
    if (lStudMesh) wing.add(lStudMesh);
    const oStudMesh = buildMergedStuds(wingOrangeStuds, orangeAbs, `WingStudsOrange${s}`);
    if (oStudMesh) wing.add(oStudMesh);
  }

  // =========================================================================
  // 5. LEFT ENGINE & RIGHT ENGINE (exclusively at the rear, mirrored)
  // =========================================================================
  const engineX = 2.05 * P;
  const engineY = 1.6 * H;

  for (const side of [-1, 1] as const) {
    const s = side < 0 ? 'L' : 'R';
    const engineGroup = new THREE.Group();
    engineGroup.name = side < 0 ? 'LeftEngine' : 'RightEngine';
    engineGroup.position.set(side * engineX, engineY, 5.2 * P);
    spaceship.add(engineGroup);

    // Forward white & lavender mounting cowling collar
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(1.12 * P, 1.18 * P, 1.4 * P, 20),
      whiteAbs,
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0, -0.5 * P);
    collar.name = `EngineCollar${s}`;
    engineGroup.add(collar);

    // Deep purple cylindrical main engine housing
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(1.22 * P, 1.18 * P, 1.6 * P, 20),
      purpleAbs,
    );
    housing.rotation.x = Math.PI / 2;
    housing.position.set(0, 0, 0.75 * P);
    housing.name = `EngineHousing${s}`;
    engineGroup.add(housing);

    // Symmetrical LEGO fin ribs on housing (top, bottom, outer, inner)
    for (const angle of [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]) {
      const rib = new THREE.Mesh(
        new THREE.BoxGeometry(0.28 * P, 0.36 * P, 1.35 * P),
        lavenderAbs,
      );
      rib.position.set(
        Math.cos(angle) * 1.18 * P,
        Math.sin(angle) * 1.18 * P,
        0.7 * P,
      );
      rib.rotation.z = angle;
      rib.name = `EngineRib${s}`;
      engineGroup.add(rib);
    }

    // Dark navy outer exhaust nozzle ring
    const nozzleRing = new THREE.Mesh(
      new THREE.CylinderGeometry(1.06 * P, 0.92 * P, 0.95 * P, 20),
      navyAbs,
    );
    nozzleRing.rotation.x = Math.PI / 2;
    nozzleRing.position.set(0, 0, 1.85 * P);
    nozzleRing.name = `EngineNozzleRing${s}`;
    engineGroup.add(nozzleRing);

    // Inner dark metal throat ring
    const innerThroat = new THREE.Mesh(
      new THREE.CylinderGeometry(0.84 * P, 0.78 * P, 0.35 * P, 20),
      technicDark,
    );
    innerThroat.rotation.x = Math.PI / 2;
    innerThroat.position.set(0, 0, 2.22 * P);
    innerThroat.name = `EngineThroat${s}`;
    engineGroup.add(innerThroat);

    // Bright cyan-blue glowing engine core disc
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.70 * P, 0.70 * P, 0.18 * P, 20),
      engineCoreMatBase.clone(),
    );
    core.rotation.x = Math.PI / 2;
    core.position.set(0, 0, 2.34 * P);
    core.name = `EngineCore${s}`;
    engineGroup.add(core);

    // Empty anchor group for LeftEngineExhaust / RightEngineExhaust (populated post-GLB load)
    const exhaustGroup = new THREE.Group();
    exhaustGroup.name =
      side < 0 ? 'LeftEngineExhaust' : 'RightEngineExhaust';
    exhaustGroup.position.set(side * engineX, engineY, 7.56 * P);
    spaceship.add(exhaustGroup);
  }

  // =========================================================================
  // 6. TOP-MOUNTED LASER CANNON (strictly centered at x = 0 behind cockpit)
  // =========================================================================
  const topCannon = new THREE.Group();
  topCannon.name = 'TopLaserCannon';
  topCannon.position.set(0, 4.8 * H, 2.15 * P);
  spaceship.add(topCannon);

  // Articulated LEGO turntable base (navy) + hinge bracket (deep purple)
  const turntable = new THREE.Mesh(
    new THREE.CylinderGeometry(0.75 * P, 0.85 * P, 0.65 * H, 16),
    navyAbs,
  );
  turntable.position.set(0, 0.32 * H, 0);
  turntable.name = 'CannonTurntableBase';
  topCannon.add(turntable);

  topCannon.add(
    createBrickBox(
      1.1 * P,
      1.25 * H,
      1.2 * P,
      purpleAbs,
      'CannonMountBracket',
      0,
      1.2 * H,
      0.05 * P,
    ),
  );

  // Articulated cannon barrel assembly (recoils along +Z on fire)
  const barrelGroup = new THREE.Group();
  barrelGroup.name = 'CannonBarrelGroup';
  barrelGroup.position.set(0, 2.15 * H, -0.05 * P);
  topCannon.add(barrelGroup);

  // Cannon receiver brick (navy & white trim)
  barrelGroup.add(
    createBrickBox(
      1.25 * P,
      1.0 * H,
      1.65 * P,
      navyAbs,
      'CannonReceiver',
      0,
      0,
      0.1 * P,
    ),
  );
  barrelGroup.add(
    createBrickBox(
      0.85 * P,
      0.45 * H,
      1.2 * P,
      whiteAbs,
      'CannonTopCap',
      0,
      0.72 * H,
      0.15 * P,
    ),
  );
  // Twin symmetrical dark purple side capacitor bricks on cannon housing
  for (const side of [-1, 1] as const) {
    barrelGroup.add(
      createBrickBox(
        0.28 * P,
        0.55 * H,
        0.95 * P,
        purpleAbs,
        side < 0 ? 'CannonPodL' : 'CannonPodR',
        side * 0.72 * P,
        0,
        0.1 * P,
      ),
    );
  }

  // Forward-pointing stepped laser barrel (-Z)
  const barrelMain = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24 * P, 0.30 * P, 2.1 * P, 14),
    technicDark,
  );
  barrelMain.rotation.x = Math.PI / 2;
  barrelMain.position.set(0, 0, -1.65 * P);
  barrelMain.name = 'CannonMainBarrel';
  barrelGroup.add(barrelMain);

  const barrelCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36 * P, 0.36 * P, 0.5 * P, 14),
    purpleAbs,
  );
  barrelCollar.rotation.x = Math.PI / 2;
  barrelCollar.position.set(0, 0, -1.05 * P);
  barrelCollar.name = 'CannonCollar';
  barrelGroup.add(barrelCollar);

  // Red emitter shroud & glowing red emitter core at the muzzle tip
  const emitterShroud = new THREE.Mesh(
    new THREE.CylinderGeometry(0.30 * P, 0.26 * P, 0.45 * P, 14),
    navyAbs,
  );
  emitterShroud.rotation.x = Math.PI / 2;
  emitterShroud.position.set(0, 0, -2.75 * P);
  emitterShroud.name = 'CannonMuzzleShroud';
  barrelGroup.add(emitterShroud);

  const emitterCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18 * P, 0.18 * P, 0.28 * P, 14),
    redEmitterMat,
  );
  emitterCore.rotation.x = Math.PI / 2;
  emitterCore.position.set(0, 0, -2.92 * P);
  emitterCore.name = 'CannonRedEmitterCore';
  barrelGroup.add(emitterCore);

  // Muzzle world-space anchor for spawning detached red laser projectiles
  const muzzleAnchor = new THREE.Group();
  muzzleAnchor.name = 'LaserMuzzleAnchor';
  muzzleAnchor.position.set(0, 0, -3.15 * P);
  barrelGroup.add(muzzleAnchor);

  // =========================================================================
  // 7. TAIL STABILISER (one centered vertical fin behind the cannon)
  // =========================================================================
  const tailStabiliser = new THREE.Group();
  tailStabiliser.name = 'TailStabiliser';
  tailStabiliser.position.set(0, 4.8 * H, 4.4 * P);
  spaceship.add(tailStabiliser);

  // Construct vertical LEGO fin profile in XY, extrude centered on X = 0
  const finShape = new THREE.Shape();
  finShape.moveTo(-1.2 * P, 0); // front base (towards cockpit/cannon)
  finShape.lineTo(1.7 * P, 0); // rear base
  finShape.lineTo(2.1 * P, 5.2 * H); // rear top
  finShape.lineTo(0.8 * P, 5.2 * H); // top leading corner
  finShape.closePath();

  const finThickness = 0.72 * P;
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: finThickness,
    bevelEnabled: true,
    bevelThickness: 0.0007,
    bevelSize: 0.0007,
    bevelSegments: 1,
  });
  finGeo.rotateY(-Math.PI / 2);
  finGeo.translate(finThickness * 0.5, 0, 0);
  const tailCoreMesh = new THREE.Mesh(finGeo, whiteAbs);
  tailCoreMesh.name = 'TailFinCore';
  tailStabiliser.add(tailCoreMesh);

  // Deep purple angled LEGO fin cap & trailing accent bricks (strictly centered)
  tailStabiliser.add(
    createBrickBox(
      0.86 * P,
      1.2 * H,
      1.6 * P,
      purpleAbs,
      'TailFinTopCap',
      0,
      5.5 * H,
      1.45 * P,
    ),
  );
  tailStabiliser.add(
    createBrickBox(
      0.86 * P,
      1.3 * H,
      0.95 * P,
      purpleAbs,
      'TailFinBaseTrim',
      0,
      0.65 * H,
      1.35 * P,
    ),
  );
  // Subtle studs along top of the tail fin
  const tailStudsMesh = buildMergedStuds(
    [
      [0, 6.1 * H, 1.05 * P],
      [0, 6.1 * H, 1.85 * P],
    ],
    purpleAbs,
    'TailFinStuds',
  );
  if (tailStudsMesh) tailStabiliser.add(tailStudsMesh);

  // =========================================================================
  // 8. LANDING GEAR (3 chunky LEGO landing legs: 1 front + 2 mirrored rear)
  // =========================================================================
  const landingGear = new THREE.Group();
  landingGear.name = 'LandingGear';
  spaceship.add(landingGear);

  const jointY = -3.0 * H;
  const strutLen = 2.0 * H;
  const footH = 0.75 * H;

  // Front support leg (x = 0, z = -4.2P)
  const frontLegPivot = new THREE.Group();
  frontLegPivot.name = 'FrontLandingLegPivot';
  frontLegPivot.position.set(0, jointY, -4.2 * P);
  landingGear.add(frontLegPivot);

  const frontJoint = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42 * P, 0.42 * P, 1.1 * P, 14),
    technicDark,
  );
  frontJoint.rotation.z = Math.PI / 2;
  frontJoint.name = 'FrontGearJoint';
  frontLegPivot.add(frontJoint);

  frontLegPivot.add(
    createBrickBox(
      0.85 * P,
      strutLen,
      0.9 * P,
      purpleAbs,
      'FrontGearStrut',
      0,
      -strutLen * 0.5,
      0,
      false,
    ),
  );
  frontLegPivot.add(
    createBrickBox(
      1.8 * P,
      footH,
      2.1 * P,
      navyAbs,
      'FrontGearFootPlate',
      0,
      -strutLen - footH * 0.5,
      -0.25 * P,
      false,
    ),
  );

  // Two mirrored rear/side legs (x = ±2.35P, z = +2.6P)
  for (const side of [-1, 1] as const) {
    const s = side < 0 ? 'L' : 'R';
    const rearPivot = new THREE.Group();
    rearPivot.name =
      side < 0 ? 'LeftRearLandingLegPivot' : 'RightRearLandingLegPivot';
    rearPivot.position.set(side * 2.35 * P, jointY, 2.6 * P);
    landingGear.add(rearPivot);

    const joint = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42 * P, 0.42 * P, 1.15 * P, 14),
      technicDark,
    );
    joint.rotation.x = Math.PI / 2;
    joint.name = `RearGearJoint${s}`;
    rearPivot.add(joint);

    rearPivot.add(
      createBrickBox(
        0.85 * P,
        strutLen,
        0.95 * P,
        purpleAbs,
        `RearGearStrut${s}`,
        0,
        -strutLen * 0.5,
        0,
        false,
      ),
    );
    rearPivot.add(
      createBrickBox(
        1.7 * P,
        footH,
        2.3 * P,
        navyAbs,
        `RearGearFootPlate${s}`,
        0,
        -strutLen - footH * 0.5,
        0,
        false,
      ),
    );
  }

  return spaceship;
}

/**
 * Exports the procedural LEGO spaceship into a binary GLB ArrayBuffer via GLTFExporter.
 */
export function exportProceduralSpaceshipToGLB(): Promise<ArrayBuffer> {
  const proceduralShip = buildProceduralBrickSpaceship();
  const exporter = new GLTFExporter();

  return new Promise((resolve, reject) => {
    exporter.parse(
      proceduralShip,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          reject(new Error('GLTFExporter did not return binary GLB data.'));
        }
      },
      (err) => {
        reject(err instanceof Error ? err : new Error('GLB export failed.'));
      },
      { binary: true },
    );
  });
}

const THRUSTER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uFlutter;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec3 pos = position;

    float tailMask = smoothstep(0.06, 0.96, uv.y);
    float waveA = sin(uv.y * 14.0 - uTime * 28.0 + uv.x * 6.28318);
    float waveB = cos(uv.y * 23.0 - uTime * 41.0 - uv.x * 12.56637);
    float radialExpand = 1.0 + tailMask * uFlutter * (0.075 * waveA + 0.045 * waveB);
    pos.xy *= radialExpand;
    pos.z += tailMask * uFlutter * 0.0045 * waveA;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const THRUSTER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPower;
  uniform float uOpacity;
  uniform vec3 uCoreColor;
  uniform vec3 uOuterColor;
  uniform float uFresnelPower;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float fresnel = pow(clamp(ndotv, 0.0, 1.0), uFresnelPower);

    float baseRamp = smoothstep(0.0, 0.08, vUv.y);
    float tailFade = 1.0 - smoothstep(0.24, 1.0, vUv.y);

    float streamA = sin(vUv.y * 18.0 - uTime * 34.0) * 0.5 + 0.5;
    float streamB = sin(vUv.y * 31.0 - uTime * 49.0 + vUv.x * 6.28318) * 0.5 + 0.5;
    float machPulse = 0.88 + 0.12 * sin(vUv.y * 22.0 - uTime * 20.0);
    float flicker = 0.87 + 0.13 * (streamA * 0.6 + streamB * 0.4);

    float hotMask = (1.0 - smoothstep(0.0, 0.68, vUv.y)) * pow(clamp(ndotv, 0.0, 1.0), 0.7);
    vec3 col = mix(uOuterColor, uCoreColor, clamp(hotMask * (0.65 + 0.35 * uPower), 0.0, 1.0));
    col *= machPulse;

    float alpha = uOpacity * fresnel * (0.38 + 0.62 * baseRamp) * tailFade * flicker;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

function createPlumeGeometry(maxRadius: number, length: number): THREE.LatheGeometry {
  const profile = [
    new THREE.Vector2(maxRadius * 0.8, 0.0),
    new THREE.Vector2(maxRadius * 1.0, length * 0.12),
    new THREE.Vector2(maxRadius * 0.9, length * 0.34),
    new THREE.Vector2(maxRadius * 0.62, length * 0.62),
    new THREE.Vector2(maxRadius * 0.28, length * 0.85),
    new THREE.Vector2(maxRadius * 0.03, length * 1.0),
  ];
  const geo = new THREE.LatheGeometry(profile, 24);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createPlumeShaderMaterial(
  coreColor: THREE.Vector3,
  outerColor: THREE.Vector3,
  fresnelPower: number,
  flutter: number,
  blending: THREE.Blending,
  side: THREE.Side,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
      uOpacity: { value: 0 },
      uFlutter: { value: flutter },
      uCoreColor: { value: coreColor },
      uOuterColor: { value: outerColor },
      uFresnelPower: { value: fresnelPower },
    },
    vertexShader: THRUSTER_VERTEX_SHADER,
    fragmentShader: THRUSTER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending,
    side,
    toneMapped: false,
  });
}

function attachExhaustVisuals(
  exhaustGroup: THREE.Object3D,
  bloomTexture: THREE.CanvasTexture,
  particleTexture: THREE.CanvasTexture,
): ExhaustAssembly {
  // 1. Inner nearly-white cyan core plume (pointing +Z)
  const coreGeo = createPlumeGeometry(0.0085, 0.048);
  const coreMat = createPlumeShaderMaterial(
    new THREE.Vector3(0.97, 1.0, 1.0),
    new THREE.Vector3(0.45, 0.94, 1.0),
    0.75,
    0.55,
    THREE.NormalBlending,
    THREE.DoubleSide,
  );
  const coreCone = new THREE.Mesh(coreGeo, coreMat);
  coreCone.name = `${exhaustGroup.name}_CorePlume`;
  coreCone.renderOrder = 2;
  coreCone.frustumCulled = false;
  exhaustGroup.add(coreCone);

  // 2. Mid electric cyan-blue plasma plume
  const midGeo = createPlumeGeometry(0.0124, 0.068);
  const midMat = createPlumeShaderMaterial(
    new THREE.Vector3(0.58, 0.95, 1.0),
    new THREE.Vector3(0.06, 0.68, 0.98),
    1.25,
    0.85,
    THREE.NormalBlending,
    THREE.DoubleSide,
  );
  const midCone = new THREE.Mesh(midGeo, midMat);
  midCone.name = `${exhaustGroup.name}_MidPlume`;
  midCone.renderOrder = 1;
  midCone.frustumCulled = false;
  exhaustGroup.add(midCone);

  // 3. Outer soft cyan glow aura
  const outerGeo = createPlumeGeometry(0.0168, 0.086);
  const outerMat = createPlumeShaderMaterial(
    new THREE.Vector3(0.24, 0.82, 1.0),
    new THREE.Vector3(0.02, 0.48, 0.94),
    1.75,
    1.0,
    THREE.AdditiveBlending,
    THREE.FrontSide,
  );
  const outerCone = new THREE.Mesh(outerGeo, outerMat);
  outerCone.name = `${exhaustGroup.name}_OuterAura`;
  outerCone.renderOrder = 3;
  outerCone.frustumCulled = false;
  exhaustGroup.add(outerCone);

  // 4. Mach shock rings inside the exhaust plume
  const shockRings: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const ringGeo = new THREE.RingGeometry(0.0038, 0.0095, 18);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xbaf3ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0, 0.014 + i * 0.02);
    ring.renderOrder = 3;
    ring.frustumCulled = false;
    exhaustGroup.add(ring);
    shockRings.push(ring);
  }

  // 5. Soft nozzle bloom halo sprite
  const bloomMat = new THREE.SpriteMaterial({
    map: bloomTexture,
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const bloomSprite = new THREE.Sprite(bloomMat);
  bloomSprite.position.set(0, 0, 0.006);
  bloomSprite.scale.set(0.04, 0.04, 1);
  bloomSprite.renderOrder = 4;
  bloomSprite.frustumCulled = false;
  exhaustGroup.add(bloomSprite);

  // 6. Animated cyan/white-blue exhaust particle stream (+Z)
  const count = 44;
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const lifetimes = new Float32Array(count);
  const maxLifetime = 0.34;

  for (let i = 0; i < count; i++) {
    const phase = i / count;
    lifetimes[i] = phase * maxLifetime;
    const angle = (i * 2.39996) % (Math.PI * 2);
    const radial = 0.0014 + ((i * 7) % 10) * 0.00055;
    velocities[i * 3] = Math.cos(angle) * radial * 2.6;
    velocities[i * 3 + 1] = Math.sin(angle) * radial * 2.6;
    velocities[i * 3 + 2] = 0.24 + ((i * 13) % 10) * 0.016;

    positions[i * 3] = velocities[i * 3] * lifetimes[i];
    positions[i * 3 + 1] = velocities[i * 3 + 1] * lifetimes[i];
    positions[i * 3 + 2] = velocities[i * 3 + 2] * lifetimes[i];
  }

  const ptGeo = new THREE.BufferGeometry();
  ptGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const ptMat = new THREE.PointsMaterial({
    map: particleTexture,
    color: 0xdff8ff,
    size: 0.012,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const points = new THREE.Points(ptGeo, ptMat);
  points.frustumCulled = false;
  points.renderOrder = 4;
  points.name = `${exhaustGroup.name}_Particles`;
  exhaustGroup.add(points);

  return {
    group: exhaustGroup,
    coreCone,
    midCone,
    outerCone,
    coreMat,
    midMat,
    outerMat,
    shockRings,
    bloomSprite,
    particles: {
      points,
      velocities,
      lifetimes,
      maxLifetime,
      material: ptMat,
    },
  };
}

function createContactShadowDisc(): THREE.Mesh {
  const tex = createSoftGlowTexture(
    'rgba(0, 0, 0, 0.55)',
    'rgba(0, 0, 0, 0.25)',
    'rgba(0, 0, 0, 0.0)',
  );
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 0.7,
  });
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), mat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.002;
  disc.name = 'ContactShadowDisc';
  return disc;
}

/**
 * Loads the spaceship GLB model via GLTFLoader (from CUSTOM_SPACESHIP_GLB_URL or the
 * exported procedural GLB buffer), centers the pivot at the spaceship body center,
 * computes groundRestOffsetY for flush landing-gear placement, and attaches all
 * runtime animation & VFX controllers.
 */
export async function loadSpaceshipAsset(
  customUrl: string | null = CUSTOM_SPACESHIP_GLB_URL,
): Promise<LoadedSpaceshipAsset> {
  const loader = new GLTFLoader();
  let gltfScene: THREE.Group;

  if (customUrl) {
    const gltf = await loader.loadAsync(customUrl);
    gltfScene = gltf.scene;
  } else {
    const glbBuffer = await exportProceduralSpaceshipToGLB();
    const gltf = await loader.parseAsync(glbBuffer, '');
    gltfScene = gltf.scene;
  }

  // Scale uniformly by wingspan (X) so proportions remain exact
  const rawBox = new THREE.Box3().setFromObject(gltfScene);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const maxHoriz = Math.max(rawSize.x, rawSize.z, 0.001);
  const uniformScale = TARGET_WINGSPAN_METERS / maxHoriz;
  gltfScene.scale.multiplyScalar(uniformScale);

  // Center pivot around the spaceship body (using CentralBody bounds if present)
  const centralBodyObj = gltfScene.getObjectByName('CentralBody');
  const pivotRefBox = centralBodyObj
    ? new THREE.Box3().setFromObject(centralBodyObj)
    : new THREE.Box3().setFromObject(gltfScene);
  const bodyCenter = new THREE.Vector3();
  pivotRefBox.getCenter(bodyCenter);

  gltfScene.position.x -= bodyCenter.x;
  gltfScene.position.y -= bodyCenter.y;
  gltfScene.position.z -= bodyCenter.z;

  // Compute groundRestOffsetY so extended landing gear feet sit flush at y = 0 when landed
  gltfScene.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(gltfScene);
  const fullSize = new THREE.Vector3();
  fullBox.getSize(fullSize);
  const groundRestOffsetY = Math.max(0.01, -fullBox.min.y);

  const root = new THREE.Group();
  root.name = 'SpaceshipRoot';
  root.add(gltfScene);

  // Bind hierarchical sub-objects
  const engineCores: THREE.Mesh[] = [];
  const exhaustAssemblies: ExhaustAssembly[] = [];

  const cyanBloomTex = createSoftGlowTexture(
    'rgba(235, 252, 255, 1.0)',
    'rgba(56, 189, 248, 0.6)',
    'rgba(14, 165, 233, 0.0)',
  );
  const cyanParticleTex = createSoftGlowTexture(
    'rgba(240, 253, 255, 1.0)',
    'rgba(103, 232, 249, 0.75)',
    'rgba(14, 165, 233, 0.0)',
  );
  const redGlowTex = createSoftGlowTexture(
    'rgba(255, 245, 245, 1.0)',
    'rgba(255, 45, 65, 0.75)',
    'rgba(255, 0, 25, 0.0)',
  );

  gltfScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.name === 'CockpitCanopy') {
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.renderOrder = 4;
        const m = obj.material as THREE.MeshPhysicalMaterial;
        m.depthWrite = false;
        m.transparent = true;
      } else {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }

      if (obj.name.startsWith('EngineCore')) {
        engineCores.push(obj);
      }
    }
  });

  const leftExhaustNode = gltfScene.getObjectByName('LeftEngineExhaust');
  const rightExhaustNode = gltfScene.getObjectByName('RightEngineExhaust');
  for (const node of [leftExhaustNode, rightExhaustNode]) {
    if (node) {
      exhaustAssemblies.push(
        attachExhaustVisuals(node, cyanBloomTex, cyanParticleTex),
      );
    }
  }

  const cannonBarrelGroup = gltfScene.getObjectByName('CannonBarrelGroup') ?? null;
  const cannonMuzzleAnchor = gltfScene.getObjectByName('LaserMuzzleAnchor') ?? null;
  const cannonEmitterObj = gltfScene.getObjectByName('CannonRedEmitterCore');
  const cannonEmitterMesh =
    cannonEmitterObj instanceof THREE.Mesh ? cannonEmitterObj : null;

  let cannonGlowSprite: THREE.Sprite | null = null;
  if (cannonMuzzleAnchor) {
    const glowMat = new THREE.SpriteMaterial({
      map: redGlowTex,
      color: 0xff2a3a,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    cannonGlowSprite = new THREE.Sprite(glowMat);
    cannonGlowSprite.scale.set(0.022, 0.022, 1);
    cannonMuzzleAnchor.add(cannonGlowSprite);
  }

  const frontLandingLegPivot =
    gltfScene.getObjectByName('FrontLandingLegPivot') ?? null;
  const leftRearLandingLegPivot =
    gltfScene.getObjectByName('LeftRearLandingLegPivot') ?? null;
  const rightRearLandingLegPivot =
    gltfScene.getObjectByName('RightRearLandingLegPivot') ?? null;

  const landingShadowDisc = createContactShadowDisc();
  const barrelBaseZ = cannonBarrelGroup ? cannonBarrelGroup.position.z : 0;

  const setLandingGearDeployment = (deploy: number) => {
    const d = THREE.MathUtils.clamp(deploy, 0, 1);
    const retract = 1 - d;

    // Front leg swings backward (+Z) neatly under nose keel
    if (frontLandingLegPivot) {
      frontLandingLegPivot.rotation.x = -retract * (Math.PI * 0.48);
    }
    // Left/right rear legs swing symmetrically inward toward X = 0
    if (leftRearLandingLegPivot) {
      leftRearLandingLegPivot.rotation.z = retract * (Math.PI * 0.46);
    }
    if (rightRearLandingLegPivot) {
      rightRearLandingLegPivot.rotation.z = -retract * (Math.PI * 0.46);
    }
  };

  // Start extended
  setLandingGearDeployment(1);

  // Reusable thruster color palettes (zero per-frame allocations)
  const CORE_HOVER_INNER = new THREE.Vector3(0.92, 1.0, 1.0);
  const CORE_HOVER_OUTER = new THREE.Vector3(0.35, 0.92, 1.0);
  const MID_HOVER_INNER = new THREE.Vector3(0.45, 0.92, 1.0);
  const MID_HOVER_OUTER = new THREE.Vector3(0.04, 0.62, 0.98);
  const OUTER_HOVER_INNER = new THREE.Vector3(0.18, 0.78, 1.0);
  const OUTER_HOVER_OUTER = new THREE.Vector3(0.02, 0.42, 0.92);

  const CORE_THRUST_INNER = new THREE.Vector3(1.0, 0.99, 0.88);
  const CORE_THRUST_OUTER = new THREE.Vector3(1.0, 0.84, 0.25);
  const MID_THRUST_INNER = new THREE.Vector3(1.0, 0.64, 0.12);
  const MID_THRUST_OUTER = new THREE.Vector3(0.98, 0.28, 0.02);
  const OUTER_THRUST_INNER = new THREE.Vector3(1.0, 0.46, 0.05);
  const OUTER_THRUST_OUTER = new THREE.Vector3(0.92, 0.18, 0.01);

  const RING_HOVER_COLOR = new THREE.Color(0xbaf3ff);
  const RING_THRUST_COLOR = new THREE.Color(0xffe699);
  const BLOOM_HOVER_COLOR = new THREE.Color(0x38bdf8);
  const BLOOM_THRUST_COLOR = new THREE.Color(0xff8418);
  const PARTICLE_HOVER_COLOR = new THREE.Color(0xdff8ff);
  const PARTICLE_THRUST_COLOR = new THREE.Color(0xffbe55);
  const ENGINE_CORE_HOVER_COLOR = new THREE.Color(0x67e8f9);
  const ENGINE_CORE_THRUST_COLOR = new THREE.Color(0xffdf85);
  const ENGINE_CORE_HOVER_EMISSIVE = new THREE.Color(0x22d3ee);
  const ENGINE_CORE_THRUST_EMISSIVE = new THREE.Color(0xff7b00);

  const updateEffects = (
    delta: number,
    elapsed: number,
    enginePower: number,
    laserFlashIntensity: number,
    engineGlow?: number,
    forwardThrust = 0,
  ) => {
    const pwr = THREE.MathUtils.clamp(enginePower, 0, 1);
    const thrust = THREE.MathUtils.clamp(forwardThrust, 0, 1);
    const colorMix = THREE.MathUtils.smoothstep(thrust, 0.04, 0.88);
    const glow = THREE.MathUtils.clamp(
      engineGlow !== undefined
        ? engineGlow
        : pwr > 0.01
          ? Math.max(0.25, pwr)
          : 0,
      0,
      1,
    );
    const active = pwr > 0.03;
    const flameVis = active ? THREE.MathUtils.smoothstep(pwr, 0.03, 0.14) : 0;
    const flickerA = 0.92 + Math.sin(elapsed * 34) * 0.08;
    const flickerB = 0.94 + Math.cos(elapsed * 47) * 0.06;

    for (const core of engineCores) {
      const cMat = core.material as THREE.MeshStandardMaterial;
      cMat.color
        .copy(ENGINE_CORE_HOVER_COLOR)
        .lerp(ENGINE_CORE_THRUST_COLOR, active ? colorMix : 0);
      cMat.emissive
        .copy(ENGINE_CORE_HOVER_EMISSIVE)
        .lerp(ENGINE_CORE_THRUST_EMISSIVE, active ? colorMix : 0);
      cMat.emissiveIntensity = active
        ? 0.45 + Math.max(glow, pwr) * 2.4 + colorMix * 1.1
        : glow > 0.02
          ? 0.24
          : 0.06;
    }

    for (const exh of exhaustAssemblies) {
      // Identical length, brightness, and shape on both left and right engines
      exh.coreCone.visible = active;
      exh.midCone.visible = active;
      exh.outerCone.visible = active;

      if (active) {
        const lenScale =
          (0.36 + Math.pow(pwr, 1.1) * 0.36 + thrust * 1.14) *
          flickerA *
          (0.35 + 0.65 * flameVis);
        const coreLenScale = lenScale * (1.0 + colorMix * 0.14);
        const radScale =
          (0.76 + pwr * 0.24 + thrust * 0.22) *
          flickerB *
          (0.5 + 0.5 * flameVis);

        exh.coreCone.scale.set(radScale, radScale, coreLenScale);
        exh.midCone.scale.set(radScale, radScale, lenScale);
        exh.outerCone.scale.set(radScale, radScale, lenScale);

        exh.coreMat.uniforms.uCoreColor.value
          .copy(CORE_HOVER_INNER)
          .lerp(CORE_THRUST_INNER, colorMix);
        exh.coreMat.uniforms.uOuterColor.value
          .copy(CORE_HOVER_OUTER)
          .lerp(CORE_THRUST_OUTER, colorMix);
        exh.coreMat.uniforms.uTime.value = elapsed;
        exh.coreMat.uniforms.uPower.value = pwr;
        exh.coreMat.uniforms.uOpacity.value =
          flameVis * Math.min(1, 0.82 + pwr * 0.12 + colorMix * 0.08);

        exh.midMat.uniforms.uCoreColor.value
          .copy(MID_HOVER_INNER)
          .lerp(MID_THRUST_INNER, colorMix);
        exh.midMat.uniforms.uOuterColor.value
          .copy(MID_HOVER_OUTER)
          .lerp(MID_THRUST_OUTER, colorMix);
        exh.midMat.uniforms.uTime.value = elapsed;
        exh.midMat.uniforms.uPower.value = pwr;
        exh.midMat.uniforms.uOpacity.value =
          flameVis * Math.min(0.98, 0.64 + pwr * 0.16 + colorMix * 0.16);

        exh.outerMat.uniforms.uCoreColor.value
          .copy(OUTER_HOVER_INNER)
          .lerp(OUTER_THRUST_INNER, colorMix);
        exh.outerMat.uniforms.uOuterColor.value
          .copy(OUTER_HOVER_OUTER)
          .lerp(OUTER_THRUST_OUTER, colorMix);
        exh.outerMat.uniforms.uTime.value = elapsed;
        exh.outerMat.uniforms.uPower.value = pwr;
        exh.outerMat.uniforms.uOpacity.value =
          flameVis * Math.min(0.78, 0.28 + pwr * 0.18 + colorMix * 0.28);
      }

      // Animated Mach shock rings pulsing backwards along +Z
      const showRings = active && pwr > 0.12;
      exh.shockRings.forEach((ring, idx) => {
        ring.visible = showRings;
        if (!showRings) return;
        const travel = (elapsed * (2.6 + pwr * 1.8 + thrust * 1.4) + idx * 0.5) % 1;
        ring.position.z =
          0.008 + travel * (0.022 + pwr * 0.032 + thrust * 0.052);
        const ringScale =
          (1.0 - travel * 0.52) * (0.72 + pwr * 0.25 + thrust * 0.28);
        ring.scale.set(ringScale, ringScale, 1);
        const rMat = ring.material as THREE.MeshBasicMaterial;
        rMat.color.copy(RING_HOVER_COLOR).lerp(RING_THRUST_COLOR, colorMix);
        rMat.opacity =
          flameVis * (1 - travel) * (0.22 + pwr * 0.28 + colorMix * 0.26);
      });

      // Soft nozzle bloom halo (only visible when flames are active)
      exh.bloomSprite.visible = active;
      if (active) {
        const bloomScale = (0.036 + pwr * 0.028 + thrust * 0.04) * flickerB;
        exh.bloomSprite.scale.set(bloomScale, bloomScale, 1);
        const bMat = exh.bloomSprite.material as THREE.SpriteMaterial;
        bMat.color.copy(BLOOM_HOVER_COLOR).lerp(BLOOM_THRUST_COLOR, colorMix);
        bMat.opacity = flameVis * (0.34 + pwr * 0.36 + colorMix * 0.22);
      }

      // Animated exhaust particle stream
      const pt = exh.particles;
      const showParticles = active && pwr > 0.06;
      pt.points.visible = showParticles;
      if (showParticles) {
        const posAttr = pt.points.geometry.getAttribute(
          'position',
        ) as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const speedMul = 0.55 + pwr * 0.85 + thrust * 0.85;

        for (let i = 0; i < pt.lifetimes.length; i++) {
          pt.lifetimes[i] += delta * speedMul;
          if (pt.lifetimes[i] >= pt.maxLifetime) {
            pt.lifetimes[i] %= pt.maxLifetime;
          }
          const t = pt.lifetimes[i];
          arr[i * 3] = pt.velocities[i * 3] * t;
          arr[i * 3 + 1] = pt.velocities[i * 3 + 1] * t;
          arr[i * 3 + 2] =
            pt.velocities[i * 3 + 2] * t * (0.55 + pwr * 0.55 + thrust * 0.95);
        }
        posAttr.needsUpdate = true;
        pt.material.color
          .copy(PARTICLE_HOVER_COLOR)
          .lerp(PARTICLE_THRUST_COLOR, colorMix);
        pt.material.opacity = flameVis * (0.4 + pwr * 0.35 + colorMix * 0.22);
        pt.material.size = 0.01 + pwr * 0.004 + thrust * 0.006;
      }
    }

    // Top laser cannon red glow + crisp firing recoil
    const flash = THREE.MathUtils.clamp(laserFlashIntensity, 0, 1);
    if (cannonEmitterMesh) {
      const eMat = cannonEmitterMesh.material as THREE.MeshStandardMaterial;
      eMat.emissiveIntensity = 1.0 + flash * 4.5;
    }
    if (cannonGlowSprite) {
      const s = 0.018 + flash * 0.036;
      cannonGlowSprite.scale.set(s, s, 1);
      (cannonGlowSprite.material as THREE.SpriteMaterial).opacity =
        0.24 + flash * 0.72;
    }
    if (cannonBarrelGroup) {
      cannonBarrelGroup.position.z = barrelBaseZ + flash * 0.008;
    }
  };

  const dispose = () => {
    cyanBloomTex.dispose();
    cyanParticleTex.dispose();
    redGlowTex.dispose();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.dispose();
      }
    });
    landingShadowDisc.geometry.dispose();
    const shadowMat = landingShadowDisc.material as THREE.MeshBasicMaterial;
    shadowMat.map?.dispose();
    shadowMat.dispose();
  };

  return {
    root,
    groundRestOffsetY,
    boundingHeight: fullSize.y,
    engineCores,
    exhaustAssemblies,
    cannonBarrelGroup,
    cannonMuzzleAnchor,
    cannonEmitterMesh,
    cannonGlowSprite,
    frontLandingLegPivot,
    leftRearLandingLegPivot,
    rightRearLandingLegPivot,
    landingShadowDisc,
    setLandingGearDeployment,
    updateEffects,
    dispose,
  };
}
