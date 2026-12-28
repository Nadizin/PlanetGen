import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Sun, Pause, Play, RotateCcw, Map as MapIcon, Wind, Grid } from 'lucide-react';
import type { MapLayer, PlanetClass, PlanetStats } from '../lib/types';
import { getLayerLegend } from '../lib/legends';

interface Globe3DCanvasProps {
  layerRgba: Uint8Array | null;
  heightmapRgba: Uint8Array | null;
  normalmapRgba: Uint8Array | null;
  specularRgba: Uint8Array | null;
  cloudsRgba: Uint8Array | null;
  texWidth: number;
  texHeight: number;
  layer: MapLayer;
  showClouds: boolean;
  stats: PlanetStats | null;
  focusTarget: { lat: number; lon: number; ts: number } | null;
  onHoverCoord: (coord: { lat: number; lon: number } | null) => void;
  onPinCoord: (coord: { lat: number; lon: number } | null) => void;
  onSwitchTo2D: () => void;
}

// Clean FrontSide Fresnel atmospheric limb glow (prevents opaque washed-out outer ring)
const LIMB_VERT = `
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  vNormalView = normalize(normalMatrix * normal);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}
`;

const LIMB_FRAG = `
uniform vec3 uColor;
uniform float uIntensity;
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  float ndotv = max(dot(normalize(vNormalView), normalize(vViewPos)), 0.0);
  float rim = pow(1.0 - ndotv, 3.8);
  gl_FragColor = vec4(uColor, clamp(rim * uIntensity, 0.0, 0.58));
}
`;

// Soft outer horizon haze that fades smoothly out to zero at the silhouette edge
const HAZE_FRAG = `
uniform vec3 uColor;
uniform float uIntensity;
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  float ndotv = max(dot(normalize(-vNormalView), normalize(vViewPos)), 0.0);
  float glow = pow(ndotv, 3.2) * 0.42 * uIntensity;
  gl_FragColor = vec4(uColor, clamp(glow, 0.0, 0.35));
}
`;

function atmosphereTint(cls: PlanetClass | undefined): { color: number; intensity: number } {
  switch (cls) {
    case 'terraformed':
    case 'oceanic':
    case 'supercontinent':
      return { color: 0x6ea8e5, intensity: 0.9 };
    case 'cold_habitable':
      return { color: 0x8db8dc, intensity: 0.85 };
    case 'mars_terraformed':
      return { color: 0x9bb7d0, intensity: 0.58 };
    case 'arid':
      return { color: 0xc99c62, intensity: 0.5 };
    case 'frozen':
      return { color: 0xadc8de, intensity: 0.55 };
    case 'volcanic':
      return { color: 0xc87442, intensity: 0.72 };
    case 'toxic':
      return { color: 0xb5b874, intensity: 0.85 };
    case 'barren':
      return { color: 0x000000, intensity: 0.0 };
    default:
      return { color: 0x6ea8e5, intensity: 0.8 };
  }
}

function makeDataTexture(
  data: Uint8Array,
  w: number,
  h: number,
  anisotropy: number,
  srgb = false,
): THREE.DataTexture {
  const copy = new Uint8Array(data);
  const tex = new THREE.DataTexture(copy, w, h, THREE.RGBAFormat);
  tex.flipY = true;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildLatLonGrid(radius: number): THREE.LineSegments {
  const verts: number[] = [];
  const pushArc = (pts: THREE.Vector3[]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      verts.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
    }
  };
  const llToV = (lat: number, lon: number) => {
    const phi = THREE.MathUtils.degToRad(90 - lat);
    const theta = THREE.MathUtils.degToRad(lon + 180);
    return new THREE.Vector3(
      -radius * Math.sin(phi) * Math.cos(theta),
      radius * Math.cos(phi),
      radius * Math.sin(phi) * Math.sin(theta),
    );
  };
  for (let lat = -60; lat <= 60; lat += 30) {
    const pts: THREE.Vector3[] = [];
    for (let lon = -180; lon <= 180; lon += 4) pts.push(llToV(lat, lon));
    pushArc(pts);
  }
  for (let lon = -180; lon < 180; lon += 30) {
    const pts: THREE.Vector3[] = [];
    for (let lat = -90; lat <= 90; lat += 4) pts.push(llToV(lat, lon));
    pushArc(pts);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.16 });
  return new THREE.LineSegments(geo, mat);
}

export const Globe3DCanvas: React.FC<Globe3DCanvasProps> = ({
  layerRgba,
  heightmapRgba,
  normalmapRgba,
  specularRgba,
  cloudsRgba,
  texWidth,
  texHeight,
  layer,
  showClouds,
  stats,
  focusTarget,
  onHoverCoord,
  onPinCoord,
  onSwitchTo2D,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  // Default: full 360° bright illumination (Luz Total) so the whole planet is clearly visible
  const [dayNight, setDayNight] = useState(false);
  const [sunAngle, setSunAngle] = useState(42);
  const [sunTilt, setSunTilt] = useState(18);
  // Gentle realistic relief scale (avoids jagged 8-bit spikes)
  const [reliefScale, setReliefScale] = useState(0.008);
  const [showAtmos, setShowAtmos] = useState(true);
  const [showGrid3D, setShowGrid3D] = useState(false);

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    planetGroup: THREE.Group;
    planetMesh: THREE.Mesh;
    planetMat: THREE.MeshStandardMaterial;
    cloudsMesh: THREE.Mesh;
    cloudsMat: THREE.MeshStandardMaterial;
    limbMesh: THREE.Mesh;
    limbMat: THREE.ShaderMaterial;
    hazeMesh: THREE.Mesh;
    hazeMat: THREE.ShaderMaterial;
    gridLines: THREE.LineSegments;
    hemiLight: THREE.HemisphereLight;
    sunLight: THREE.DirectionalLight;
    fillLight: THREE.DirectionalLight;
    ambientLight: THREE.AmbientLight;
    raycaster: THREE.Raycaster;
    maxAniso: number;
    targetCamPos: THREE.Vector3 | null;
  } | null>(null);

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', 'Planeta 3D interativo, arraste para girar e role para zoom');
    canvas.style.outlineOffset = '-2px';
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c0f14);

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      100,
    );
    camera.position.set(0, 0.5, 2.95);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.enablePan = false;
    controls.minDistance = 1.25;
    controls.maxDistance = 5.5;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.42;

    // Subtle crisp starfield
    const starCount = 1200;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 20 + Math.random() * 24;
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const sr = Math.sqrt(1 - u * u);
      starPos[i * 3] = r * sr * Math.cos(theta);
      starPos[i * 3 + 1] = r * u;
      starPos[i * 3 + 2] = r * sr * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xdbe2ec,
      size: 0.06,
      transparent: true,
      opacity: 0.5,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    // Studio 3-point lighting for full 360° visibility by default
    const hemiLight = new THREE.HemisphereLight(0xf6f9ff, 0x8ea4bd, 1.35);
    scene.add(hemiLight);
    const sunLight = new THREE.DirectionalLight(0xfffaf2, 1.35);
    sunLight.position.set(4, 1.5, 4);
    scene.add(sunLight);
    const fillLight = new THREE.DirectionalLight(0xdbe8f8, 0.72);
    fillLight.position.set(-4, -1.2, -3.5);
    scene.add(fillLight);
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.25);
    scene.add(ambientLight);

    const planetGroup = new THREE.Group();
    scene.add(planetGroup);

    const planetGeo = new THREE.SphereGeometry(1, 192, 96);
    const planetMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      normalScale: new THREE.Vector2(1.15, 1.15),
      displacementScale: 0.008,
      displacementBias: -0.004,
    });
    const planetMesh = new THREE.Mesh(planetGeo, planetMat);
    planetGroup.add(planetMesh);

    // Subtle cloud layer hugging realistically close to surface
    const cloudsGeo = new THREE.SphereGeometry(1.012, 96, 48);
    const cloudsMat = new THREE.MeshStandardMaterial({
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      roughness: 1.0,
      metalness: 0.0,
    });
    const cloudsMesh = new THREE.Mesh(cloudsGeo, cloudsMat);
    planetGroup.add(cloudsMesh);

    // Optional lat/lon wireframe grid
    const gridLines = buildLatLonGrid(1.005);
    gridLines.visible = false;
    planetGroup.add(gridLines);

    // Subtle FrontSide Fresnel atmospheric limb glow
    const limbGeo = new THREE.SphereGeometry(1.004, 96, 48);
    const limbMat = new THREE.ShaderMaterial({
      vertexShader: LIMB_VERT,
      fragmentShader: LIMB_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(0x6ea8e5) },
        uIntensity: { value: 0.85 },
      },
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false,
    });
    const limbMesh = new THREE.Mesh(limbGeo, limbMat);
    planetGroup.add(limbMesh);

    // Delicate outer horizon haze fading cleanly to 0 at silhouette edge
    const hazeGeo = new THREE.SphereGeometry(1.032, 64, 32);
    const hazeMat = new THREE.ShaderMaterial({
      vertexShader: LIMB_VERT,
      fragmentShader: HAZE_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(0x6ea8e5) },
        uIntensity: { value: 0.85 },
      },
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    const hazeMesh = new THREE.Mesh(hazeGeo, hazeMat);
    planetGroup.add(hazeMesh);

    const raycaster = new THREE.Raycaster();
    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      planetGroup,
      planetMesh,
      planetMat,
      cloudsMesh,
      cloudsMat,
      limbMesh,
      limbMat,
      hazeMesh,
      hazeMat,
      gridLines,
      hemiLight,
      sunLight,
      fillLight,
      ambientLight,
      raycaster,
      maxAniso,
      targetCamPos: null,
    };

    const raycast = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(planetMesh);
      if (hits.length === 0 || !hits[0].uv) return null;
      const uv = hits[0].uv;
      const lon = uv.x * 360 - 180;
      const lat = (uv.y - 0.5) * 180;
      return { lat: Math.max(-90, Math.min(90, lat)), lon: Math.max(-180, Math.min(180, lon)) };
    };

    let downPos = { x: 0, y: 0 };
    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      if (sceneRef.current) sceneRef.current.targetCamPos = null;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons === 0) onHoverCoord(raycast(e.clientX, e.clientY));
    };
    const onPointerLeave = () => onHoverCoord(null);
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 4) {
        const ll = raycast(e.clientX, e.clientY);
        if (ll) onPinCoord(ll);
      }
    };
    const onDblClick = () => {
      if (sceneRef.current) sceneRef.current.targetCamPos = new THREE.Vector3(0, 0.5, 2.95);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const step = 0.14;
      if (e.key === 'ArrowLeft') planetGroup.rotation.y -= step;
      else if (e.key === 'ArrowRight') planetGroup.rotation.y += step;
      else if (e.key === 'ArrowUp') planetGroup.rotation.x = Math.max(-0.9, planetGroup.rotation.x - step);
      else if (e.key === 'ArrowDown') planetGroup.rotation.x = Math.min(0.9, planetGroup.rotation.x + step);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('keydown', onKeyDown);

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const st = sceneRef.current;
      if (st?.targetCamPos) {
        camera.position.lerp(st.targetCamPos, 0.08);
        if (camera.position.distanceTo(st.targetCamPos) < 0.02) {
          st.targetCamPos = null;
        }
      }
      controls.autoRotate = autoRotateRef.current;
      cloudsMesh.rotation.y += 0.00022;
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('keydown', onKeyDown);
      controls.dispose();
      planetGeo.dispose();
      planetMat.map?.dispose();
      planetMat.normalMap?.dispose();
      planetMat.displacementMap?.dispose();
      planetMat.roughnessMap?.dispose();
      planetMat.dispose();
      cloudsGeo.dispose();
      cloudsMat.map?.dispose();
      cloudsMat.dispose();
      limbGeo.dispose();
      limbMat.dispose();
      hazeGeo.dispose();
      hazeMat.dispose();
      gridLines.geometry.dispose();
      (gridLines.material as THREE.Material).dispose();
      starGeo.dispose();
      starMat.dispose();
      renderer.dispose();
      container.removeChild(canvas);
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !layerRgba || texWidth <= 0 || texHeight <= 0) return;
    s.planetMat.map?.dispose();
    const tex = makeDataTexture(layerRgba, texWidth, texHeight, s.maxAniso, true);
    s.planetMat.map = tex;

    const analytical =
      layer === 'infrared' || layer === 'tectonics' || layer === 'territories' || layer === 'atlas';
    if (analytical) {
      s.planetMat.emissive.set(0xffffff);
      s.planetMat.emissiveMap = tex;
      s.planetMat.emissiveIntensity = dayNight ? 0.42 : 0.72;
      s.planetMat.roughness = 0.92;
    } else {
      s.planetMat.emissive.set(0x000000);
      s.planetMat.emissiveMap = null;
      s.planetMat.emissiveIntensity = 0.0;
      s.planetMat.roughness = layer === 'satellite' ? 0.95 : 0.88;
    }
    s.planetMat.needsUpdate = true;
  }, [layerRgba, texWidth, texHeight, layer, dayNight]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !heightmapRgba || texWidth <= 0 || texHeight <= 0) return;
    s.planetMat.displacementMap?.dispose();
    s.planetMat.displacementMap = makeDataTexture(heightmapRgba, texWidth, texHeight, s.maxAniso, false);
    s.planetMat.needsUpdate = true;
  }, [heightmapRgba, texWidth, texHeight]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !normalmapRgba || texWidth <= 0 || texHeight <= 0) return;
    s.planetMat.normalMap?.dispose();
    s.planetMat.normalMap = makeDataTexture(normalmapRgba, texWidth, texHeight, s.maxAniso, false);
    s.planetMat.needsUpdate = true;
  }, [normalmapRgba, texWidth, texHeight]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    s.planetMat.displacementScale = reliefScale;
    s.planetMat.displacementBias = -reliefScale * 0.48;
    s.cloudsMesh.scale.setScalar(1.0 + reliefScale * 0.45);
  }, [reliefScale]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !specularRgba || texWidth <= 0 || texHeight <= 0) return;
    s.planetMat.roughnessMap?.dispose();
    s.planetMat.roughnessMap =
      layer === 'satellite' ? makeDataTexture(specularRgba, texWidth, texHeight, s.maxAniso, false) : null;
    s.planetMat.needsUpdate = true;
  }, [specularRgba, texWidth, texHeight, layer]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !cloudsRgba || texWidth <= 0 || texHeight <= 0) return;
    s.cloudsMat.map?.dispose();
    s.cloudsMat.map = makeDataTexture(cloudsRgba, texWidth, texHeight, s.maxAniso, true);
    s.cloudsMat.needsUpdate = true;
  }, [cloudsRgba, texWidth, texHeight]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    const allowClouds =
      showClouds &&
      layer !== 'infrared' &&
      layer !== 'tectonics' &&
      layer !== 'territories' &&
      layer !== 'atlas' &&
      stats?.planetClass !== 'barren';
    s.cloudsMesh.visible = allowClouds;

    const tint = atmosphereTint(stats?.planetClass);
    const atten = layer === 'infrared' || layer === 'tectonics' || layer === 'atlas' ? 0.2 : 1.0;
    s.limbMat.uniforms.uColor.value.setHex(tint.color);
    s.limbMat.uniforms.uIntensity.value = tint.intensity * atten;
    s.hazeMat.uniforms.uColor.value.setHex(tint.color);
    s.hazeMat.uniforms.uIntensity.value = tint.intensity * atten;
    const atmosVisible = showAtmos && tint.intensity > 0.01;
    s.limbMesh.visible = atmosVisible;
    s.hazeMesh.visible = atmosVisible;

    s.gridLines.visible = showGrid3D;
    // Gentle axial tilt for natural orientation
    s.planetGroup.rotation.z = THREE.MathUtils.degToRad((stats?.axialTiltDeg ?? 0) * 0.55);
  }, [showClouds, showAtmos, showGrid3D, layer, stats]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    const az = THREE.MathUtils.degToRad(sunAngle);
    const el = THREE.MathUtils.degToRad(sunTilt);
    const r = 5.5;
    s.sunLight.position.set(
      Math.cos(el) * Math.cos(az) * r,
      Math.sin(el) * r,
      Math.cos(el) * Math.sin(az) * r,
    );
    s.fillLight.position.set(-s.sunLight.position.x, -s.sunLight.position.y * 0.5, -s.sunLight.position.z);

    if (dayNight) {
      s.hemiLight.intensity = 0.2;
      s.sunLight.intensity = 2.4;
      s.fillLight.intensity = 0.08;
      s.ambientLight.intensity = 0.14;
    } else {
      // Full bright 360° illumination so the entire planet is clearly readable
      s.hemiLight.intensity = 1.35;
      s.sunLight.intensity = 1.35;
      s.fillLight.intensity = 0.72;
      s.ambientLight.intensity = 0.25;
    }
    if (stats?.star?.colorHex) {
      s.sunLight.color.set(stats.star.colorHex);
    } else {
      s.sunLight.color.set(0xfffaf2);
    }
  }, [sunAngle, sunTilt, dayNight, stats]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !focusTarget) return;
    const phi = THREE.MathUtils.degToRad(90 - focusTarget.lat);
    const theta = THREE.MathUtils.degToRad(focusTarget.lon + 180);
    const dist = 2.35;
    const pos = new THREE.Vector3(
      -dist * Math.sin(phi) * Math.cos(theta),
      dist * Math.cos(phi),
      dist * Math.sin(phi) * Math.sin(theta),
    );
    pos.applyEuler(s.planetGroup.rotation);
    s.targetCamPos = pos;
    setAutoRotate(false);
  }, [focusTarget]);

  const legend = getLayerLegend(layer, stats);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0c0f14]">
      <div ref={mountRef} className="h-full w-full" />

      <button
        onClick={onSwitchTo2D}
        className="absolute top-3 left-3 flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#15191e]/95 hover:bg-[#1c2128] border border-[#2a313b] hover:border-[#4f8cc9]/60 text-xs font-medium text-[#e6ebf1] shadow-lg transition-colors"
      >
        <MapIcon className="w-3.5 h-3.5 text-[#4f8cc9]" />
        Voltar ao Mapa 2D
      </button>

      {/* 3D Planet Controls */}
      <div className="absolute top-3 right-3 flex flex-col gap-2 bg-[#15191e]/95 border border-[#2a313b] rounded p-2.5 shadow-xl w-52">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAutoRotate((v) => !v)}
            className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-sm text-[11px] bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] transition-colors"
          >
            {autoRotate ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {autoRotate ? 'Pausar' : 'Girar'}
          </button>
          <button
            onClick={() => setDayNight((v) => !v)}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-sm text-[11px] border transition-colors ${
              !dayNight
                ? 'bg-[#1c2128] text-[#e6ebf1] border-[#4f8cc9]/60'
                : 'bg-[#c78d46]/15 text-[#e0b277] border-[#c78d46]/45'
            }`}
          >
            <Sun className="w-3 h-3" />
            {dayNight ? 'Dia/Noite' : 'Luz Total'}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setShowAtmos((v) => !v)}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-sm text-[11px] border transition-colors ${
              showAtmos
                ? 'bg-[#1c2128] text-[#e6ebf1] border-[#4f8cc9]/60'
                : 'bg-[#0f1215] text-[#6c7785] border-[#2a313b]'
            }`}
          >
            <Wind className="w-3 h-3" />
            Atmosfera
          </button>
          <button
            onClick={() => setShowGrid3D((v) => !v)}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-sm text-[11px] border transition-colors ${
              showGrid3D
                ? 'bg-[#1c2128] text-[#e6ebf1] border-[#4f8cc9]/60'
                : 'bg-[#0f1215] text-[#6c7785] border-[#2a313b]'
            }`}
          >
            <Grid className="w-3 h-3" />
            Grade 3D
          </button>
        </div>

        <button
          onClick={() => {
            if (sceneRef.current) {
              sceneRef.current.targetCamPos = new THREE.Vector3(0, 0.5, 2.95);
            }
          }}
          className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded-sm text-[11px] bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] transition-colors"
          title="Centralizar planeta"
        >
          <RotateCcw className="w-3 h-3" />
          Centralizar
        </button>

        {dayNight && (
          <>
            <label className="block">
              <div className="flex justify-between text-[10px] text-[#95a0ae] mb-1">
                <span>Ângulo Solar</span>
                <span className="font-mono-data text-[#e6ebf1]">{sunAngle}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                value={sunAngle}
                onChange={(e) => setSunAngle(Number(e.target.value))}
                className="planet-slider"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-[10px] text-[#95a0ae] mb-1">
                <span>Inclinação Solar</span>
                <span className="font-mono-data text-[#e6ebf1]">{sunTilt}°</span>
              </div>
              <input
                type="range"
                min={-60}
                max={60}
                value={sunTilt}
                onChange={(e) => setSunTilt(Number(e.target.value))}
                className="planet-slider"
              />
            </label>
          </>
        )}

        <label className="block">
          <div className="flex justify-between text-[10px] text-[#95a0ae] mb-1">
            <span>Relevo 3D</span>
            <span className="font-mono-data text-[#e6ebf1]">
              {Math.round((reliefScale / 0.032) * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={0.032}
            step={0.001}
            value={reliefScale}
            onChange={(e) => setReliefScale(Number(e.target.value))}
            className="planet-slider"
          />
        </label>

        <div className="text-[10px] text-[#6c7785] pt-1 border-t border-[#2a313b] leading-relaxed">
          <div>Arraste para girar o planeta</div>
          <div>Role para zoom, setas giram</div>
        </div>
      </div>

      {/* Color Legend HUD */}
      <div className="absolute bottom-3 right-3 max-w-[260px] bg-[#15191e]/95 border border-[#2a313b] rounded px-3 py-2 shadow-xl pointer-events-none">
        <div className="text-[11px] font-semibold text-[#e6ebf1]">{legend.title}</div>
        {legend.subtitle && (
          <div className="text-[10px] text-[#95a0ae] mt-0.5">{legend.subtitle}</div>
        )}
        {legend.gradient && (
          <div className="mt-2">
            <div
              className="h-2.5 w-full rounded-[2px] border border-[#2a313b]"
              style={{ background: legend.gradient }}
            />
            <div className="flex justify-between text-[10px] text-[#95a0ae] mt-1 font-mono-data">
              <span>{legend.minLabel}</span>
              {legend.midLabel && <span>{legend.midLabel}</span>}
              <span>{legend.maxLabel}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
