import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  LoadedSpaceshipAsset,
  loadSpaceshipAsset,
} from '../ar/createBrickSpaceship';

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

export function SpaceshipPreviewCanvas() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let disposed = false;
    let frameId = 0;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    renderer.setSize(
      container.clientWidth || 320,
      container.clientHeight || 240,
    );
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      38,
      (container.clientWidth || 320) / (container.clientHeight || 240),
      0.04,
      20,
    );
    camera.position.set(0.30, 0.17, 0.32);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x334155, 1.15);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1e0, 2.25);
    key.position.set(1.2, 2.0, 1.4);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.9);
    rim.position.set(-1.2, 0.8, -1.4);
    scene.add(rim);

    // Gentle underside fill for bottom-view landing gear inspection
    const underFill = new THREE.DirectionalLight(0xa5b4fc, 0.55);
    underFill.position.set(0.2, -1.5, 0.5);
    scene.add(underFill);

    // Subtle circular display pad
    const pad = new THREE.Mesh(
      new THREE.RingGeometry(0.145, 0.155, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      }),
    );
    pad.position.y = 0.001;
    scene.add(pad);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.045, 0);
    controls.enablePan = false;
    controls.enableZoom = true;
    controls.minDistance = 0.24;
    controls.maxDistance = 0.85;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.autoRotate = !isSoftwareGl;
    controls.autoRotateSpeed = 1.25;
    controls.minPolarAngle = 0.05;
    controls.maxPolarAngle = Math.PI - 0.05;
    controls.update();

    const shipRig = new THREE.Group();
    scene.add(shipRig);

    let assetRef: LoadedSpaceshipAsset | null = null;

    void loadSpaceshipAsset().then((asset) => {
      if (disposed) {
        asset.dispose();
        return;
      }
      assetRef = asset;
      shipRig.add(asset.root);
      scene.add(asset.landingShadowDisc);
      asset.setLandingGearDeployment(0);
      shipRig.position.y = asset.groundRestOffsetY + 0.05;
    });

    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();
      const hoverBob = Math.sin(elapsed * 2.2) * 0.008;

      if (assetRef) {
        shipRig.position.y = assetRef.groundRestOffsetY + 0.05 + hoverBob;
        assetRef.updateEffects(delta, elapsed, 0.85, 0);
        const s = 1.18;
        assetRef.landingShadowDisc.scale.set(s, s, 1);
        (
          assetRef.landingShadowDisc.material as THREE.MeshBasicMaterial
        ).opacity = 0.42;
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    const handleResize = () => {
      if (disposed) return;
      const w = container.clientWidth || 320;
      const h = container.clientHeight || 240;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener(
        'webglcontextrestored',
        onRestored,
      );
      controls.dispose();
      assetRef?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div className="relative h-full w-full select-none">
      <div ref={mountRef} className="h-full w-full" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#F0EFEC] text-xs font-medium text-[#111111]/75">
          3D preview paused while graphics context resets.
        </div>
      )}
    </div>
  );
}
