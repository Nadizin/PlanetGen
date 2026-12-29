import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Sun, Pause, Play, RotateCcw, Map as MapIcon, Wind, Grid } from 'lucide-react';
import type { MapLayer, PlanetStats, TerritoryViewMode } from '../lib/types';
import type { SatelliteStyle, TextureQuality } from '../lib/preferences';
import { getLayerLegend } from '../lib/legends';
import { createThreeGeoArrayTextures, loadGeoAtlasArrays } from '../lib/geoAtlas';
import {
  getAtmosphereVisual,
  PLANET_SURFACE_GLSL,
  planetClassToInt,
} from '../lib/planetSurfaceShader';

interface Globe3DCanvasProps {
  layerRgba: Uint8Array | null;
  heightmapRgba: Uint8Array | null;
  normalmapRgba: Uint8Array | null;
  specularRgba: Uint8Array | null;
  cloudsRgba: Uint8Array | null;
  physARgba: Uint8Array | null;
  physBRgba: Uint8Array | null;
  cityLightsRgba: Uint8Array | null;
  texWidth: number;
  texHeight: number;
  layer: MapLayer;
  territoryViewMode: TerritoryViewMode;
  satelliteStyle: SatelliteStyle;
  showClouds: boolean;
  textureQuality: TextureQuality;
  orbitalPostProcess: boolean;
  stats: PlanetStats | null;
  focusTarget: { lat: number; lon: number; ts: number } | null;
  onHoverCoord: (coord: { lat: number; lon: number } | null) => void;
  onPinCoord: (coord: { lat: number; lon: number } | null) => void;
  onSwitchTo2D: () => void;
}

const PLANET_VERT = `
uniform sampler2D uHeightMap;
uniform float uReliefScale;
out vec2 vUv;
out vec3 vObjPos;
out vec3 vWorldPos;
out vec3 vWorldNormal;

void main() {
  vUv = uv;
  vObjPos = normalize(position);
  float h = texture(uHeightMap, uv).r;
  float disp = (h - 0.48) * uReliefScale;
  vec3 displaced = position + normal * disp;
  vec4 wp = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PLANET_FRAG = `
precision highp float;
precision highp sampler2DArray;

uniform sampler2D uBaseLayer;
uniform sampler2D uPhysA;
uniform sampler2D uPhysB;
uniform sampler2D uNormalMap;
uniform sampler2D uCityLights;
uniform sampler2DArray uGeoAlbedo;
uniform sampler2DArray uGeoPbr;

uniform float uUseRealSatellite;
uniform float uAnalytical;
uniform float uShowCityLights;
uniform int uPlanetClass;
uniform vec3 uAtmosColor;
uniform float uAtmosDensity;
uniform float uPostProcess;
uniform float uDayNight;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uCamDist;
uniform float uHexStartDist;
uniform float uHexEndDist;

in vec2 vUv;
in vec3 vObjPos;
in vec3 vWorldPos;
in vec3 vWorldNormal;
out vec4 fragColor;

${PLANET_SURFACE_GLSL}

// Prevent mipmap seam line along the SphereGeometry ±180° longitude wrap
vec4 sampleEquirectSeamFree(sampler2D tex, vec2 uv) {
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  if (abs(dx.x) > 0.5) dx.x -= sign(dx.x);
  if (abs(dy.x) > 0.5) dy.x -= sign(dy.x);
  return textureGrad(tex, uv, dx, dy);
}

void main() {
  vec3 Ngeom = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 Lfill = normalize(vec3(-L.x, -L.y * 0.4, -L.z));
  float ndotv = max(dot(Ngeom, V), 0.0);

  // Tangent basis around unit sphere normal for macro & micro normal perturbation
  vec3 upRef = abs(Ngeom.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, Ngeom));
  vec3 B = normalize(cross(Ngeom, T));

  vec3 pObj = normalize(vObjPos);
  vec3 dPdx = dFdx(pObj);
  vec3 dPdy = dFdy(pObj);
  float nightMask = smoothstep(-0.02, -0.32, dot(Ngeom, L));
  vec3 cityLight = (uDayNight > 0.5 && uShowCityLights > 0.5)
    ? sampleEquirectSeamFree(uCityLights, vUv).rgb * nightMask * 0.78
    : vec3(0.0);

  if (uUseRealSatellite > 0.5) {
    float hexWeight = smoothstep(uHexStartDist, uHexEndDist, uCamDist);
    vec4 physA = sampleEquirectSeamFree(uPhysA, vUv);
    vec4 physB = sampleEquirectSeamFree(uPhysB, vUv);

    SurfaceEval se = evaluatePlanetSurface(
      uPlanetClass,
      physA,
      physB,
      uGeoAlbedo,
      uGeoPbr,
      pObj,
      dPdx,
      dPdy,
      hexWeight
    );

    vec3 macroN = sampleEquirectSeamFree(uNormalMap, vUv).rgb * 2.0 - 1.0;
    float microStr = mix(0.45, 0.85, hexWeight);
    vec3 pertN = normalize(
      Ngeom
      + T * (macroN.x * 0.85 + se.microNxy.x * microStr)
      + B * (-macroN.y * 0.85 + se.microNxy.y * microStr)
    );

    vec3 lit;
    float specStr = (1.0 - se.roughness);
    if (uDayNight > 0.5) {
      float ndl = dot(pertN, L);
      float diff = smoothstep(-0.08, 0.95, ndl) * 1.38;
      float hemi = 0.08 + 0.06 * pertN.y;
      vec3 H = normalize(L + V);
      float specPow = mix(14.0, 64.0, specStr);
      float spec = pow(max(dot(pertN, H), 0.0), specPow) * specStr * max(ndl, 0.0);
      lit = se.albedo * (uSunColor * diff + vec3(0.55, 0.65, 0.80) * hemi) * mix(0.68, 1.0, se.ao);
      lit += uSunColor * spec * (se.isWater > 0.2 ? 0.55 : 0.14);
    } else {
      // Full bright 360° illumination (Luz Total)
      float sun = max(dot(pertN, L), 0.0);
      float fill = max(dot(pertN, Lfill), 0.0);
      float top = 0.5 + 0.5 * pertN.y;
      vec3 lightSum = uSunColor * (0.48 + sun * 0.66)
        + vec3(0.84, 0.90, 0.98) * (0.28 + fill * 0.34)
        + vec3(0.95, 0.97, 1.00) * (top * 0.22);
      vec3 H = normalize(L + V);
      float specPow = mix(16.0, 56.0, specStr);
      float spec = pow(max(dot(pertN, H), 0.0), specPow) * specStr * 0.32;
      lit = se.albedo * lightSum * mix(0.72, 1.0, se.ao);
      lit += uSunColor * spec * (se.isWater > 0.2 ? 0.9 : 0.2);
    }

    float rimHaze = pow(1.0 - ndotv, 2.6) * 0.65 + 0.08;
    vec3 finalRgb = applyOrbitalPost(lit, se.emissive + cityLight, uAtmosColor, uAtmosDensity, rimHaze, uPostProcess);
    fragColor = vec4(finalRgb, 1.0);
    return;
  }

  // Analytical layer rendering (Elevation, Infrared, Water, Biomes, Tectonics, Territories, Atlas)
  vec3 baseCol = sampleEquirectSeamFree(uBaseLayer, vUv).rgb;
  vec3 macroN = sampleEquirectSeamFree(uNormalMap, vUv).rgb * 2.0 - 1.0;
  vec3 pertN = normalize(Ngeom + T * (macroN.x * 0.5) + B * (-macroN.y * 0.5));
  if (uAnalytical > 0.5) {
    float ndl = max(dot(pertN, L), 0.0);
    float gain = uDayNight > 0.5 ? (0.48 + ndl * 0.65) : (0.86 + ndl * 0.22);
    fragColor = vec4(clamp(baseCol * gain, 0.0, 1.0), 1.0);
  } else {
    float ndl = max(dot(pertN, L), 0.0);
    float fill = max(dot(pertN, Lfill), 0.0);
    float gain = uDayNight > 0.5 ? (0.18 + ndl * 1.12) : (0.72 + ndl * 0.38 + fill * 0.24);
    fragColor = vec4(clamp(baseCol * gain + cityLight, 0.0, 1.0), 1.0);
  }
}
`;

// Clean FrontSide Fresnel atmospheric limb glow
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

function makePlaceholderTex(): THREE.DataTexture {
  const data = new Uint8Array([128, 128, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function makeDataTexture(
  data: Uint8Array,
  w: number,
  h: number,
  anisotropy: number,
  srgb = false,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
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
  specularRgba: _specularRgba,
  cloudsRgba,
  physARgba,
  physBRgba,
  cityLightsRgba,
  texWidth,
  texHeight,
  layer,
  territoryViewMode,
  satelliteStyle,
  showClouds,
  textureQuality,
  orbitalPostProcess,
  stats,
  focusTarget,
  onHoverCoord,
  onPinCoord,
  onSwitchTo2D,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [dayNight, setDayNight] = useState(false);
  const [showCityLights, setShowCityLights] = useState(true);
  const [sunAngle, setSunAngle] = useState(42);
  const [sunTilt, setSunTilt] = useState(18);
  const [reliefScale, setReliefScale] = useState(0.008);
  const [showAtmos, setShowAtmos] = useState(true);
  const [showGrid3D, setShowGrid3D] = useState(false);
  const [atlasReady, setAtlasReady] = useState(false);

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    planetGroup: THREE.Group;
    planetMesh: THREE.Mesh;
    planetMat: THREE.ShaderMaterial;
    cloudsMesh: THREE.Mesh;
    cloudsMat: THREE.MeshStandardMaterial;
    limbMesh: THREE.Mesh;
    limbMat: THREE.ShaderMaterial;
    hazeMesh: THREE.Mesh;
    hazeMat: THREE.ShaderMaterial;
    gridLines: THREE.LineSegments;
    hemiLight: THREE.HemisphereLight;
    sunLight: THREE.DirectionalLight;
    raycaster: THREE.Raycaster;
    maxAniso: number;
    geoAlbedoTex: THREE.DataArrayTexture | null;
    geoPbrTex: THREE.DataArrayTexture | null;
    baseTex: THREE.DataTexture | null;
    heightTex: THREE.DataTexture | null;
    normalTex: THREE.DataTexture | null;
    physATex: THREE.DataTexture | null;
    physBTex: THREE.DataTexture | null;
    cityLightsTex: THREE.DataTexture | null;
    targetCamPos: THREE.Vector3 | null;
  } | null>(null);

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const cloudsVisibleRef = useRef(false);
  const needsRenderRef = useRef(true);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping; // Tone mapping handled inside shared orbital post shader
    const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());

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
      0.05,
      100,
    );
    camera.position.set(0, 0.5, 2.95);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.enablePan = false;
    controls.minDistance = 1.14;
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

    // Lighting for clouds mesh
    const hemiLight = new THREE.HemisphereLight(0xf6f9ff, 0x8ea4bd, 1.35);
    scene.add(hemiLight);
    const sunLight = new THREE.DirectionalLight(0xfffaf2, 1.35);
    sunLight.position.set(4, 1.5, 4);
    scene.add(sunLight);

    const planetGroup = new THREE.Group();
    scene.add(planetGroup);

    const placeholder = makePlaceholderTex();
    const blackPlaceholder = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    blackPlaceholder.needsUpdate = true;
    const emptyArr = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1);
    emptyArr.needsUpdate = true;

    const planetGeo = new THREE.SphereGeometry(1, 224, 112);
    const planetMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
      uniforms: {
        uHeightMap: { value: placeholder },
        uReliefScale: { value: 0.008 },
        uBaseLayer: { value: placeholder },
        uPhysA: { value: placeholder },
        uPhysB: { value: placeholder },
        uNormalMap: { value: placeholder },
        uCityLights: { value: blackPlaceholder },
        uGeoAlbedo: { value: emptyArr },
        uGeoPbr: { value: emptyArr },
        uUseRealSatellite: { value: 0.0 },
        uAnalytical: { value: 0.0 },
        uShowCityLights: { value: 0.0 },
        uPlanetClass: { value: 1 },
        uAtmosColor: { value: new THREE.Vector3(0.43, 0.66, 0.9) },
        uAtmosDensity: { value: 0.6 },
        uPostProcess: { value: 1.0 },
        uDayNight: { value: 0.0 },
        uSunDir: { value: new THREE.Vector3(0.6, 0.25, 0.75).normalize() },
        uSunColor: { value: new THREE.Vector3(1.0, 0.98, 0.95) },
        uCamDist: { value: 2.95 },
        uHexStartDist: { value: 2.45 },
        uHexEndDist: { value: 1.35 },
      },
    });
    const planetMesh = new THREE.Mesh(planetGeo, planetMat);
    planetGroup.add(planetMesh);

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

    const gridLines = buildLatLonGrid(1.005);
    gridLines.visible = false;
    planetGroup.add(gridLines);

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
      raycaster,
      maxAniso,
      geoAlbedoTex: null,
      geoPbrTex: null,
      baseTex: null,
      heightTex: null,
      normalTex: null,
      physATex: null,
      physBTex: null,
      cityLightsTex: null,
      targetCamPos: null,
    };

    let disposed = false;
    loadGeoAtlasArrays()
      .then((data) => {
        if (disposed || !sceneRef.current) return;
        const aniso = textureQuality === 'high' ? maxAniso : Math.min(4, maxAniso);
        const { albedoTex, pbrTex } = createThreeGeoArrayTextures(data, aniso);
        sceneRef.current.geoAlbedoTex = albedoTex;
        sceneRef.current.geoPbrTex = pbrTex;
        sceneRef.current.planetMat.uniforms.uGeoAlbedo.value = albedoTex;
        sceneRef.current.planetMat.uniforms.uGeoPbr.value = pbrTex;
        emptyArr.dispose();
        setAtlasReady(true);
      })
      .catch(() => {
        // Fallback keeps baseLayer visible
      });

    const invMatrix = new THREE.Matrix4();
    const localRay = new THREE.Ray();
    const unitSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1);
    const hitPoint = new THREE.Vector3();

    const raycast = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      planetMesh.updateWorldMatrix(true, false);
      invMatrix.copy(planetMesh.matrixWorld).invert();
      localRay.copy(raycaster.ray).applyMatrix4(invMatrix);
      if (!localRay.intersectSphere(unitSphere, hitPoint)) return null;
      const lat = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(hitPoint.y, -1, 1)));
      const lon = THREE.MathUtils.radToDeg(Math.atan2(-hitPoint.z, hitPoint.x));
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
      if (sceneRef.current) {
        sceneRef.current.targetCamPos = new THREE.Vector3(0, 0.5, 2.95);
        needsRenderRef.current = true;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const step = 0.14;
      if (e.key === 'ArrowLeft') planetGroup.rotation.y -= step;
      else if (e.key === 'ArrowRight') planetGroup.rotation.y += step;
      else if (e.key === 'ArrowUp') planetGroup.rotation.x = Math.max(-0.9, planetGroup.rotation.x - step);
      else if (e.key === 'ArrowDown') planetGroup.rotation.x = Math.min(0.9, planetGroup.rotation.x + step);
      else return;
      needsRenderRef.current = true;
    };

    let controlsChanged = true;
    const onControlsChange = () => {
      controlsChanged = true;
    };
    controls.addEventListener('change', onControlsChange);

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
      needsRenderRef.current = true;
    });
    ro.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const st = sceneRef.current;
      let active = autoRotateRef.current || cloudsVisibleRef.current || needsRenderRef.current;
      if (st?.targetCamPos) {
        camera.position.lerp(st.targetCamPos, 0.08);
        if (camera.position.distanceTo(st.targetCamPos) < 0.02) {
          st.targetCamPos = null;
        }
        active = true;
      }
      controls.autoRotate = autoRotateRef.current;
      if (cloudsVisibleRef.current) {
        cloudsMesh.rotation.y += 0.00022;
      }
      controls.update();
      if (controlsChanged) {
        active = true;
        controlsChanged = false;
      }
      if (!active) return;
      needsRenderRef.current = false;
      if (st) {
        st.planetMat.uniforms.uCamDist.value = camera.position.length();
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener('change', onControlsChange);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('keydown', onKeyDown);
      controls.dispose();
      planetGeo.dispose();
      planetMat.dispose();
      placeholder.dispose();
      blackPlaceholder.dispose();
      emptyArr.dispose();
      sceneRef.current?.geoAlbedoTex?.dispose();
      sceneRef.current?.geoPbrTex?.dispose();
      sceneRef.current?.baseTex?.dispose();
      sceneRef.current?.heightTex?.dispose();
      sceneRef.current?.normalTex?.dispose();
      sceneRef.current?.physATex?.dispose();
      sceneRef.current?.physBTex?.dispose();
      sceneRef.current?.cityLightsTex?.dispose();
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
    s.baseTex?.dispose();
    const aniso = textureQuality === 'high' ? s.maxAniso : Math.min(4, s.maxAniso);
    const tex = makeDataTexture(layerRgba, texWidth, texHeight, aniso, false);
    s.baseTex = tex;
    s.planetMat.uniforms.uBaseLayer.value = tex;
    needsRenderRef.current = true;
  }, [layerRgba, texWidth, texHeight, textureQuality]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !heightmapRgba || texWidth <= 0 || texHeight <= 0) return;
    s.heightTex?.dispose();
    const tex = makeDataTexture(heightmapRgba, texWidth, texHeight, 2, false);
    s.heightTex = tex;
    s.planetMat.uniforms.uHeightMap.value = tex;
    needsRenderRef.current = true;
  }, [heightmapRgba, texWidth, texHeight]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !normalmapRgba || texWidth <= 0 || texHeight <= 0) return;
    s.normalTex?.dispose();
    const aniso = textureQuality === 'high' ? s.maxAniso : Math.min(4, s.maxAniso);
    const tex = makeDataTexture(normalmapRgba, texWidth, texHeight, aniso, false);
    s.normalTex = tex;
    s.planetMat.uniforms.uNormalMap.value = tex;
    needsRenderRef.current = true;
  }, [normalmapRgba, texWidth, texHeight, textureQuality]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !physARgba || texWidth <= 0 || texHeight <= 0) return;
    s.physATex?.dispose();
    const tex = makeDataTexture(physARgba, texWidth, texHeight, 2, false);
    s.physATex = tex;
    s.planetMat.uniforms.uPhysA.value = tex;
    needsRenderRef.current = true;
  }, [physARgba, texWidth, texHeight]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !physBRgba || texWidth <= 0 || texHeight <= 0) return;
    s.physBTex?.dispose();
    const tex = makeDataTexture(physBRgba, texWidth, texHeight, 2, false);
    s.physBTex = tex;
    s.planetMat.uniforms.uPhysB.value = tex;
    needsRenderRef.current = true;
  }, [physBRgba, texWidth, texHeight]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !cityLightsRgba || texWidth <= 0 || texHeight <= 0) return;
    s.cityLightsTex?.dispose();
    const aniso = textureQuality === 'high' ? s.maxAniso : Math.min(4, s.maxAniso);
    const tex = makeDataTexture(cityLightsRgba, texWidth, texHeight, aniso, false);
    s.cityLightsTex = tex;
    s.planetMat.uniforms.uCityLights.value = tex;
    needsRenderRef.current = true;
  }, [cityLightsRgba, texWidth, texHeight, textureQuality]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !cloudsRgba || texWidth <= 0 || texHeight <= 0) return;
    s.cloudsMat.map?.dispose();
    const aniso = textureQuality === 'high' ? s.maxAniso : Math.min(4, s.maxAniso);
    s.cloudsMat.map = makeDataTexture(cloudsRgba, texWidth, texHeight, aniso, true);
    s.cloudsMat.needsUpdate = true;
    needsRenderRef.current = true;
  }, [cloudsRgba, texWidth, texHeight, textureQuality]);

  // Sync shader mode & texture quality uniforms
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    const useReal =
      layer === 'satellite' &&
      satelliteStyle === 'realistic' &&
      Boolean(physARgba && physBRgba && normalmapRgba && atlasReady);
    const analytical =
      layer === 'infrared' || layer === 'tectonics' || layer === 'territories' || layer === 'atlas';
    const atmos = getAtmosphereVisual(stats?.planetClass, stats?.surfacePressureAtm);

    s.planetMat.uniforms.uUseRealSatellite.value = useReal ? 1.0 : 0.0;
    s.planetMat.uniforms.uAnalytical.value = analytical ? 1.0 : 0.0;
    s.planetMat.uniforms.uShowCityLights.value =
      dayNight && showCityLights && layer === 'satellite' ? 1.0 : 0.0;
    s.planetMat.uniforms.uPlanetClass.value = planetClassToInt(stats?.planetClass);
    s.planetMat.uniforms.uAtmosColor.value.set(atmos.color[0], atmos.color[1], atmos.color[2]);
    s.planetMat.uniforms.uAtmosDensity.value = atmos.density;
    s.planetMat.uniforms.uPostProcess.value = orbitalPostProcess ? 1.0 : 0.0;
    s.planetMat.uniforms.uHexStartDist.value = textureQuality === 'high' ? 2.55 : 1.78;
    s.planetMat.uniforms.uHexEndDist.value = textureQuality === 'high' ? 1.38 : 1.22;

    if (s.geoAlbedoTex && s.geoPbrTex) {
      const aniso = textureQuality === 'high' ? s.maxAniso : Math.min(4, s.maxAniso);
      s.geoAlbedoTex.anisotropy = aniso;
      s.geoPbrTex.anisotropy = aniso;
      s.geoAlbedoTex.needsUpdate = true;
      s.geoPbrTex.needsUpdate = true;
    }

    const allowClouds =
      showClouds &&
      layer !== 'infrared' &&
      layer !== 'tectonics' &&
      layer !== 'territories' &&
      layer !== 'atlas' &&
      stats?.planetClass !== 'barren';
    s.cloudsMesh.visible = allowClouds;
    cloudsVisibleRef.current = allowClouds;

    const atten = layer === 'infrared' || layer === 'tectonics' || layer === 'atlas' ? 0.2 : 1.0;
    const cHex = new THREE.Color(atmos.color[0], atmos.color[1], atmos.color[2]);
    s.limbMat.uniforms.uColor.value.copy(cHex);
    s.limbMat.uniforms.uIntensity.value = atmos.density * 1.15 * atten;
    s.hazeMat.uniforms.uColor.value.copy(cHex);
    s.hazeMat.uniforms.uIntensity.value = atmos.density * 1.15 * atten;
    const atmosVisible = showAtmos && atmos.density > 0.01;
    s.limbMesh.visible = atmosVisible;
    s.hazeMesh.visible = atmosVisible;

    s.gridLines.visible = showGrid3D;
    s.planetGroup.rotation.z = THREE.MathUtils.degToRad((stats?.axialTiltDeg ?? 0) * 0.55);
    needsRenderRef.current = true;
  }, [
    showClouds,
    showAtmos,
    showGrid3D,
    layer,
    stats,
    physARgba,
    physBRgba,
    normalmapRgba,
    atlasReady,
    textureQuality,
    satelliteStyle,
    orbitalPostProcess,
    dayNight,
    showCityLights,
  ]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    s.planetMat.uniforms.uReliefScale.value = reliefScale;
    s.cloudsMesh.scale.setScalar(1.0 + reliefScale * 0.45);
    needsRenderRef.current = true;
  }, [reliefScale]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    const az = THREE.MathUtils.degToRad(sunAngle);
    const el = THREE.MathUtils.degToRad(sunTilt);
    const r = 5.5;
    const sx = Math.cos(el) * Math.cos(az) * r;
    const sy = Math.sin(el) * r;
    const sz = Math.cos(el) * Math.sin(az) * r;
    s.sunLight.position.set(sx, sy, sz);
    s.planetMat.uniforms.uSunDir.value.set(sx, sy, sz).normalize();
    s.planetMat.uniforms.uDayNight.value = dayNight ? 1.0 : 0.0;

    if (dayNight) {
      s.hemiLight.intensity = 0.2;
      s.sunLight.intensity = 2.4;
    } else {
      s.hemiLight.intensity = 1.35;
      s.sunLight.intensity = 1.35;
    }
    const c = new THREE.Color(stats?.star?.colorHex || '#fffaf2');
    s.sunLight.color.copy(c);
    s.planetMat.uniforms.uSunColor.value.set(c.r, c.g, c.b);
    needsRenderRef.current = true;
  }, [sunAngle, sunTilt, dayNight, stats]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !focusTarget) return;
    const phi = THREE.MathUtils.degToRad(90 - focusTarget.lat);
    const theta = THREE.MathUtils.degToRad(focusTarget.lon + 180);
    const dist = 2.15;
    const pos = new THREE.Vector3(
      -dist * Math.sin(phi) * Math.cos(theta),
      dist * Math.cos(phi),
      dist * Math.sin(phi) * Math.sin(theta),
    );
    pos.applyEuler(s.planetGroup.rotation);
    s.targetCamPos = pos;
    needsRenderRef.current = true;
    setAutoRotate(false);
  }, [focusTarget]);

  const legend = getLayerLegend(layer, stats, territoryViewMode);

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
              needsRenderRef.current = true;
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
            <label className="flex items-center gap-2 text-[11px] text-[#e6ebf1] cursor-pointer pt-0.5 select-none">
              <input
                type="checkbox"
                checked={showCityLights}
                onChange={(e) => setShowCityLights(e.target.checked)}
              />
              <span>Luzes de cidade</span>
            </label>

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
        {legend.swatches && (
          <div className="mt-1.5 grid grid-cols-1 gap-1">
            {legend.swatches.map((s) => (
              <div key={s.label} className="flex items-center gap-1.5 text-[10px] text-[#95a0ae]">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                  style={{ backgroundColor: s.color }}
                />
                <span className="truncate">{s.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
