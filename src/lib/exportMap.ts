import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import type {
  MapLayer,
  PlanetStats,
  ProjectionType,
  TerritoryInfo,
  TerritoryViewMode,
} from './types';
import type { SatelliteStyle, TextureQuality } from './preferences';
import { forwardProject } from './projections';
import { getTerrainDetailTexture } from './detailTexture';
import {
  getWebGL2MaxAnisotropy,
  loadGeoAtlasArrays,
  uploadGeoArraysToWebGL2,
} from './geoAtlas';
import {
  getAtmosphereVisual,
  PLANET_SURFACE_GLSL,
  planetClassToInt,
} from './planetSurfaceShader';

export type ExportFormat = 'png' | 'webp' | 'jpeg';
export type ExportResolution = 1024 | 2048 | 4096 | 8192;

export interface ExportOptions {
  layer: MapLayer;
  territoryViewMode?: TerritoryViewMode;
  satelliteStyle: SatelliteStyle;
  projection: ProjectionType;
  width: ExportResolution;
  format: ExportFormat;
  includeClouds: boolean;
  includeGrid: boolean;
  includeLabels: boolean;
  includeWind: boolean;
  orbitalPostProcess: boolean;
  textureQuality: TextureQuality;
}

export interface ExportRenderParams {
  stats: PlanetStats;
  texWidth: number;
  texHeight: number;
  layerRgba: Uint8Array;
  cloudsRgba: Uint8Array | null;
  specularRgba: Uint8Array | null;
  normalmapRgba: Uint8Array | null;
  physARgba: Uint8Array | null;
  physBRgba: Uint8Array | null;
}

const EXPORT_VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const EXPORT_FRAG = `#version 300 es
precision highp float;
precision highp sampler2DArray;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_map;
uniform sampler2D u_clouds;
uniform sampler2D u_detail;
uniform sampler2D u_specular;
uniform sampler2D u_physA;
uniform sampler2D u_physB;
uniform sampler2D u_normalMap;
uniform sampler2DArray u_geoAlbedo;
uniform sampler2DArray u_geoPbr;
uniform vec4 u_tileRect; // x0, y0, tw, th in full-image [0..1] top-left space
uniform float u_useRealSatellite;
uniform int u_planetClass;
uniform vec3 u_atmosColor;
uniform float u_atmosDensity;
uniform float u_postProcess;
uniform float u_hexWeight;
uniform float u_showClouds;
uniform float u_detailStrength;
uniform int u_proj;

const float PI = 3.14159265359;
const float MAX_MERC = 2.68190567;

${PLANET_SURFACE_GLSL}

bool inverseMap(vec2 n, int proj, out vec2 uv, out vec2 uvCont, out float edgeAlpha) {
  edgeAlpha = 1.0;
  float pxScale = max(fwidth(n.x), fwidth(n.y));
  if (abs(n.y) > 1.0 + pxScale) return false;

  if (proj == 0) {
    uvCont = vec2((n.x + 1.0) * 0.5, 0.5 - clamp(n.y, -1.0, 1.0) * 0.5);
    uv = vec2(fract(uvCont.x), uvCont.y);
    edgeAlpha = 1.0 - smoothstep(1.0 - pxScale, 1.0 + pxScale, abs(n.y));
    return edgeAlpha > 0.005;
  } else if (proj == 3) {
    float y = clamp(n.y, -1.0, 1.0) * MAX_MERC;
    float phi = 2.0 * atan(exp(y)) - PI * 0.5;
    uvCont = vec2((n.x + 1.0) * 0.5, 0.5 - phi / PI);
    uv = vec2(fract(uvCont.x), uvCont.y);
    edgeAlpha = 1.0 - smoothstep(1.0 - pxScale, 1.0 + pxScale, abs(n.y));
    return edgeAlpha > 0.005;
  } else if (proj == 2) {
    float d = length(n);
    float fw = max(fwidth(d), 0.0005);
    edgeAlpha = 1.0 - smoothstep(1.0 - fw * 1.15, 1.0 + fw * 1.15, d);
    if (edgeAlpha <= 0.005) return false;
    float ny = clamp(n.y, -0.99999, 0.99999);
    float theta = asin(ny);
    float cosT = max(cos(theta), 0.0001);
    float sinPhi = clamp((2.0 * theta + sin(2.0 * theta)) / PI, -1.0, 1.0);
    float phi = asin(sinPhi);
    float lonNorm = clamp(n.x / cosT, -1.0, 1.0);
    uv = vec2(lonNorm * 0.5 + 0.5, 0.5 - phi / PI);
    uvCont = uv;
    return true;
  } else if (proj == 4) {
    float targetY = clamp(n.y, -1.0, 1.0) * 1.4223;
    float phi = clamp(n.y * (PI * 0.5), -PI * 0.5, PI * 0.5);
    for (int i = 0; i < 6; i++) {
      float p2 = phi * phi;
      float p4 = p2 * p2;
      float d = 1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4));
      float dp = 1.007226 + p2 * (0.045255 + p4 * (-0.311325 + 0.259866 * p2 - 0.065076 * p4));
      phi = clamp(phi - (phi * d - targetY) / max(0.4, dp), -PI * 0.5, PI * 0.5);
    }
    float p2 = phi * phi;
    float p4 = p2 * p2;
    float l = 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4));
    float xMax = l / 0.8707;
    float sdf = max(abs(n.x) - xMax, abs(n.y) - 1.0);
    float fw = max(fwidth(sdf), 0.0005);
    edgeAlpha = 1.0 - smoothstep(-fw * 0.8, fw * 1.1, sdf);
    if (edgeAlpha <= 0.005) return false;
    float lonNorm = clamp(n.x / xMax, -1.0, 1.0);
    uv = vec2(lonNorm * 0.5 + 0.5, 0.5 - phi / PI);
    uvCont = uv;
    return true;
  } else {
    float absNy = clamp(abs(n.y), 0.0, 1.0);
    float u = absNy;
    for (int i = 0; i < 5; i++) {
      float u2 = u * u;
      float u4 = u2 * u2;
      float f = u * (1.0145 - 0.045 * u2 + 0.0305 * u4) - absNy;
      float fp = 1.0145 - 0.135 * u2 + 0.1525 * u4;
      u = clamp(u - f / max(0.2, fp), 0.0, 1.0);
    }
    float xScale = max(0.5322, 1.0 - 0.056 * u - 0.312 * u * u - 0.098 * pow(u, 4.0));
    float sdf = max(abs(n.x) - xScale, abs(n.y) - 1.0);
    float fw = max(fwidth(sdf), 0.0005);
    edgeAlpha = 1.0 - smoothstep(-fw * 0.8, fw * 1.1, sdf);
    if (edgeAlpha <= 0.005) return false;
    float lonNorm = clamp(n.x / xScale, -1.0, 1.0);
    float latNorm = sign(n.y) * u;
    uv = vec2(lonNorm * 0.5 + 0.5, 0.5 - latNorm * 0.5);
    uvCont = uv;
    return true;
  }
}

void main() {
  // Map local tile UV (GL bottom-left origin) to global full-image top-left [0..1]
  float gx = u_tileRect.x + v_uv.x * u_tileRect.z;
  float gy = u_tileRect.y + (1.0 - v_uv.y) * u_tileRect.w;
  vec2 n = vec2(gx * 2.0 - 1.0, 1.0 - gy * 2.0);
  vec3 bg = vec3(0.058, 0.070, 0.082);
  vec2 uv = vec2(0.5);
  vec2 uvCont = vec2(0.5);
  float edgeAlpha;
  bool inside = inverseMap(n, u_proj, uv, uvCont, edgeAlpha);
  uv.y = clamp(uv.y, 0.0005, 0.9995);
  uvCont.y = uv.y;
  vec3 spherePos = uvToSpherePos(uvCont);
  vec3 dPdx = dFdx(spherePos);
  vec3 dPdy = dFdy(spherePos);
  if (!inside) {
    outColor = vec4(bg, 1.0);
    return;
  }

  vec4 mapCol;
  if (u_useRealSatellite > 0.5) {
    vec4 physA = texture(u_physA, uvCont);
    vec4 physB = texture(u_physB, uvCont);
    SurfaceEval se = evaluatePlanetSurface(
      u_planetClass,
      physA,
      physB,
      u_geoAlbedo,
      u_geoPbr,
      spherePos,
      dPdx,
      dPdy,
      u_hexWeight
    );

    vec3 macroN = texture(u_normalMap, uvCont).rgb * 2.0 - 1.0;
    vec3 norm = normalize(vec3(
      macroN.x * 1.15 + se.microNxy.x * 0.48,
      -macroN.y * 1.15 + se.microNxy.y * 0.48,
      max(0.25, macroN.z)
    ));
    vec3 sunDir = normalize(vec3(-0.56, -0.44, 0.70));
    vec3 fillDir = normalize(vec3(0.48, 0.42, 0.76));
    float sun = max(dot(norm, sunDir), 0.0);
    float fill = max(dot(norm, fillDir), 0.0);
    float shade = clamp((0.36 + sun * 0.60 + fill * 0.16) * mix(0.62, 1.0, se.ao), 0.28, 1.24);
    vec3 lightTint = mix(
      vec3(shade * (1.0 + sun * 0.055), shade, shade * (1.0 + (1.0 - sun) * 0.05)),
      vec3(0.84 + 0.16 * shade),
      se.isWater
    );
    vec3 lit = se.albedo * lightTint;
    if (se.isWater > 0.05) {
      vec3 hVec = normalize(sunDir + vec3(0.0, 0.0, 1.0));
      float spec = pow(max(dot(norm, hVec), 0.0), mix(18.0, 48.0, 1.0 - se.roughness));
      lit += vec3(0.16, 0.20, 0.24) * spec * se.isWater * (1.0 - se.roughness);
    }
    float viewHaze = 0.06 + (1.0 - se.isWater) * 0.04;
    mapCol = vec4(applyOrbitalPost(lit, se.emissive, u_atmosColor, u_atmosDensity, viewHaze, u_postProcess), 1.0);
  } else {
    mapCol = texture(u_map, uvCont);
    if (u_detailStrength > 0.01) {
      float rough = texture(u_specular, uvCont).r;
      float landMask = smoothstep(0.35, 0.72, rough);
      if (landMask > 0.01) {
        vec4 dMacro = texture(u_detail, uvCont * vec2(26.0, 13.0));
        vec4 dMicro = texture(u_detail, uvCont * vec2(92.0, 46.0));
        float grain = (dMacro.g * 0.55 + dMicro.g * 0.45) - 0.5;
        float ridge = dMacro.r * 0.55 + dMicro.r * 0.45;
        float shadeMod = 1.0 + (grain * 0.16 + (ridge - 0.5) * 0.14) * u_detailStrength * landMask;
        mapCol.rgb = clamp(mapCol.rgb * shadeMod, 0.0, 1.0);
      }
    }
  }

  if (u_showClouds > 0.5) {
    vec4 cloud = texture(u_clouds, uvCont);
    mapCol.rgb = mix(mapCol.rgb, cloud.rgb, cloud.a * 0.85);
  }

  outColor = vec4(mix(bg, mapCol.rgb, edgeAlpha), 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Export shader error: ${info}`);
  }
  return s;
}

function projToInt(p: ProjectionType): number {
  switch (p) {
    case 'equirectangular':
      return 0;
    case 'robinson':
      return 1;
    case 'mollweide':
      return 2;
    case 'mercator':
      return 3;
    case 'natural_earth':
      return 4;
  }
}

function normToPx(nx: number, ny: number, w: number, h: number): { x: number; y: number } {
  return { x: (nx * 0.5 + 0.5) * w, y: (0.5 - ny * 0.5) * h };
}

function drawExportOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: ExportOptions,
  stats: PlanetStats,
): void {
  const scale = w / 1280;

  if (opts.includeGrid) {
    const step = 30;
    ctx.strokeStyle = 'rgba(230, 235, 241, 0.17)';
    ctx.lineWidth = Math.max(0.8, 0.9 * scale);
    ctx.beginPath();
    for (let lat = -60; lat <= 60; lat += step) {
      let first = true;
      for (let lon = -180; lon <= 180; lon += 4) {
        const n = forwardProject(lat, lon, opts.projection);
        if (!n) continue;
        const p = normToPx(n.nx, n.ny, w, h);
        if (first) {
          ctx.moveTo(p.x, p.y);
          first = false;
        } else ctx.lineTo(p.x, p.y);
      }
    }
    for (let lon = -180; lon <= 180; lon += step) {
      let first = true;
      const maxLat = opts.projection === 'mercator' ? 82 : 90;
      for (let lat = -maxLat; lat <= maxLat; lat += 3) {
        const n = forwardProject(lat, lon, opts.projection);
        if (!n) continue;
        const p = normToPx(n.nx, n.ny, w, h);
        if (first) {
          ctx.moveTo(p.x, p.y);
          first = false;
        } else ctx.lineTo(p.x, p.y);
      }
    }
    ctx.stroke();
  }

  if (
    opts.projection === 'robinson' ||
    opts.projection === 'mollweide' ||
    opts.projection === 'natural_earth'
  ) {
    ctx.strokeStyle = 'rgba(149, 160, 174, 0.45)';
    ctx.lineWidth = Math.max(1.0, 1.2 * scale);
    ctx.beginPath();
    let first = true;
    for (let lat = -90; lat <= 90; lat += 2) {
      const n = forwardProject(lat, 180, opts.projection)!;
      const p = normToPx(n.nx, n.ny, w, h);
      if (first) {
        ctx.moveTo(p.x, p.y);
        first = false;
      } else ctx.lineTo(p.x, p.y);
    }
    for (let lat = 90; lat >= -90; lat -= 2) {
      const n = forwardProject(lat, -180, opts.projection)!;
      const p = normToPx(n.nx, n.ny, w, h);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  if (opts.layer === 'water' && opts.includeWind && stats.windField && stats.windField.length > 0) {
    const arrowScale = 14 * scale;
    ctx.lineWidth = Math.max(1.0, 1.3 * scale);
    ctx.lineCap = 'round';
    for (const wv of stats.windField) {
      const mag = Math.hypot(wv.u, wv.v);
      if (mag < 0.08) continue;
      const n = forwardProject(wv.lat, wv.lon, opts.projection);
      if (!n) continue;
      const p = normToPx(n.nx, n.ny, w, h);
      const len = Math.min(1.15, Math.max(0.38, mag)) * arrowScale;
      const dx = (wv.u / mag) * len;
      const dy = (-wv.v / mag) * len;
      const ang = Math.atan2(dy, dx);
      const head = Math.max(3.2 * scale, len * 0.32);
      const m = Math.max(0, Math.min(1, wv.moisture));
      const r = Math.round(217 + (125 - 217) * m);
      const g = Math.round(160 + (211 - 160) * m);
      const b = Math.round(91 + (252 - 91) * m);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.80)`;
      const x0 = p.x - dx * 0.45;
      const y0 = p.y - dy * 0.45;
      const x1 = p.x + dx * 0.55;
      const y1 = p.y + dy * 0.55;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1 - head * Math.cos(ang - 0.52), y1 - head * Math.sin(ang - 0.52));
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - head * Math.cos(ang + 0.52), y1 - head * Math.sin(ang + 0.52));
      ctx.stroke();
    }
  }

  if (!opts.includeLabels) return;

  if (
    stats.territories.length > 0 &&
    (opts.layer === 'territories' ||
      opts.layer === 'satellite' ||
      opts.layer === 'biomes' ||
      opts.layer === 'elevation' ||
      opts.layer === 'atlas')
  ) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fs = Math.round(11 * scale);
    ctx.font = `600 ${fs}px system-ui, -apple-system, sans-serif`;

    const drawT = (t: TerritoryInfo) => {
      const n = forwardProject(t.capitalLat, t.capitalLon, opts.projection);
      if (!n) return;
      const p = normToPx(n.nx, n.ny, w, h);
      if (opts.layer === 'territories') {
        const isLife = opts.territoryViewMode === 'life_frequency';
        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = isLife ? '#dc3258' : 'rgba(15, 18, 21, 0.9)';
        ctx.lineWidth = (isLife ? 1.8 : 2) * scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y, (isLife ? 4.0 : 3.4) * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = '#e6ebf1';
        ctx.strokeStyle = 'rgba(15, 18, 21, 0.9)';
        ctx.lineWidth = 2 * scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.8 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.lineWidth = 3 * scale;
      ctx.strokeStyle = 'rgba(15, 18, 21, 0.88)';
      ctx.strokeText(t.name, p.x, p.y - 10 * scale);
      ctx.fillStyle = '#f2f5f8';
      ctx.fillText(t.name, p.x, p.y - 10 * scale);
    };
    for (const t of stats.territories) drawT(t);

    if (opts.layer === 'territories' && stats.cities && stats.cities.length > 0) {
      for (const c of stats.cities) {
        if (c.tier === 1) continue;
        if (opts.territoryViewMode !== 'life_frequency' && c.tier > 2) continue;
        const n = forwardProject(c.lat, c.lon, opts.projection);
        if (!n) continue;
        const p = normToPx(n.nx, n.ny, w, h);
        ctx.fillStyle = c.tier === 2 ? '#fb923c' : '#7dd3fc';
        ctx.strokeStyle = 'rgba(15, 18, 21, 0.9)';
        ctx.lineWidth = 1.4 * scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y, (c.tier === 2 ? 2.8 : 2.0) * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  if (
    (opts.layer === 'tectonics' || opts.layer === 'infrared') &&
    stats.hotspots &&
    stats.hotspots.length > 0
  ) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const fs = Math.round(10 * scale);
    ctx.font = `600 ${fs}px system-ui, -apple-system, sans-serif`;
    for (const hs of stats.hotspots) {
      const n = forwardProject(hs.lat, hs.lon, opts.projection);
      if (!n) continue;
      const p = normToPx(n.nx, n.ny, w, h);
      const r = 5 * scale;
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#0f1215';
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - r);
      ctx.lineTo(p.x + r * 0.9, p.y + r * 0.75);
      ctx.lineTo(p.x - r * 0.9, p.y + r * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.lineWidth = 2.6 * scale;
      ctx.strokeStyle = 'rgba(15, 18, 21, 0.88)';
      ctx.strokeText(hs.name, p.x + 7 * scale, p.y);
      ctx.fillStyle = '#fde68a';
      ctx.fillText(hs.name, p.x + 7 * scale, p.y);
    }
  }
}

function uploadRgbaTex(
  gl: WebGL2RenderingContext,
  data: Uint8Array | null,
  w: number,
  h: number,
): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  if (data && w > 0 && h > 0) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  } else {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([15, 18, 21, 255]),
    );
  }
  return tex;
}

/**
 * Renders the exported map in bounded WebGL2 tiles (max 2048x1024 per tile, no MSAA)
 * and streams raw RGBA chunks to Rust for native PNG/JPEG/WebP encoding.
 * Avoids 8K WebKitGTK/Cairo surface crashes on Linux AppImage and cuts peak VRAM dramatically.
 */
export async function renderAndSaveExport(
  opts: ExportOptions,
  params: ExportRenderParams,
): Promise<string | null> {
  const ext = opts.format === 'jpeg' ? 'jpg' : opts.format;
  const safeName = params.stats.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const styleSuffix =
    opts.layer === 'satellite'
      ? `-${opts.satelliteStyle}`
      : opts.layer === 'territories' && opts.territoryViewMode === 'life_frequency'
        ? '-vida'
        : '';
  const defaultPath = `${safeName || 'planet'}-${opts.layer}${styleSuffix}-${opts.width}x${opts.width / 2}.${ext}`;

  const filePath = await save({
    title: 'Exportar Mapa',
    defaultPath,
    filters: [{ name: `Imagem ${opts.format.toUpperCase()}`, extensions: [ext] }],
  });
  if (!filePath) return null;

  const glCanvas = document.createElement('canvas');
  const gl = glCanvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) {
    throw new Error('WebGL2 indisponível para renderizar a exportação.');
  }

  const maxDim = Math.min(
    gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number,
  );
  const outW = opts.width;
  const outH = Math.max(256, Math.floor(outW / 2));
  const tileW = Math.min(outW, 2048, maxDim);
  const tileH = Math.min(outH, 1024, maxDim);
  glCanvas.width = tileW;
  glCanvas.height = tileH;

  const vs = compileShader(gl, gl.VERTEX_SHADER, EXPORT_VERT);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, EXPORT_FRAG);
  const program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Export link error: ${gl.getProgramInfoLog(program)}`);
  }
  gl.useProgram(program);

  const verts = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
  const buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const mapTex = uploadRgbaTex(gl, params.layerRgba, params.texWidth, params.texHeight);
  const cloudTex = uploadRgbaTex(gl, params.cloudsRgba, params.texWidth, params.texHeight);
  const specularTex = uploadRgbaTex(gl, params.specularRgba, params.texWidth, params.texHeight);
  const physATex = uploadRgbaTex(gl, params.physARgba, params.texWidth, params.texHeight);
  const physBTex = uploadRgbaTex(gl, params.physBRgba, params.texWidth, params.texHeight);
  const normalTex = uploadRgbaTex(gl, params.normalmapRgba, params.texWidth, params.texHeight);

  const detailTex = gl.createTexture()!;
  const detail = getTerrainDetailTexture(512);
  gl.bindTexture(gl.TEXTURE_2D, detailTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    detail.size,
    detail.size,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    detail.data,
  );
  gl.generateMipmap(gl.TEXTURE_2D);

  let geoAlbedoTex: WebGLTexture | null = null;
  let geoPbrTex: WebGLTexture | null = null;
  const wantReal =
    opts.layer === 'satellite' &&
    opts.satelliteStyle === 'realistic' &&
    Boolean(params.physARgba && params.physBRgba && params.normalmapRgba);

  try {
    if (wantReal) {
      const atlas = await loadGeoAtlasArrays();
      const maxAniso = getWebGL2MaxAnisotropy(gl);
      const aniso = opts.textureQuality === 'high' ? maxAniso : Math.min(4, maxAniso);
      const uploaded = uploadGeoArraysToWebGL2(gl, atlas, aniso);
      geoAlbedoTex = uploaded.albedoTex;
      geoPbrTex = uploaded.pbrTex;
    }

    const bind2d = (unit: number, name: string, tex: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(program, name), unit);
    };

    bind2d(0, 'u_map', mapTex);
    bind2d(1, 'u_clouds', cloudTex);
    bind2d(2, 'u_detail', detailTex);
    bind2d(3, 'u_specular', specularTex);
    bind2d(4, 'u_physA', physATex);
    bind2d(5, 'u_physB', physBTex);
    bind2d(6, 'u_normalMap', normalTex);

    if (geoAlbedoTex && geoPbrTex) {
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, geoAlbedoTex);
      gl.uniform1i(gl.getUniformLocation(program, 'u_geoAlbedo'), 7);
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, geoPbrTex);
      gl.uniform1i(gl.getUniformLocation(program, 'u_geoPbr'), 8);
    }

    const atmos = getAtmosphereVisual(params.stats.planetClass, params.stats.surfacePressureAtm);
    const allowClouds =
      opts.includeClouds &&
      opts.layer !== 'infrared' &&
      opts.layer !== 'tectonics' &&
      opts.layer !== 'territories';
    const detailStrength =
      opts.layer === 'satellite'
        ? opts.satelliteStyle === 'classic'
          ? 1.0
          : 0.0
        : opts.layer === 'elevation'
          ? 0.65
          : opts.layer === 'biomes'
            ? 0.52
            : opts.layer === 'atlas'
              ? 0.25
              : 0.0;

    gl.uniform1f(gl.getUniformLocation(program, 'u_useRealSatellite'), wantReal && geoAlbedoTex ? 1.0 : 0.0);
    gl.uniform1i(gl.getUniformLocation(program, 'u_planetClass'), planetClassToInt(params.stats.planetClass));
    gl.uniform3f(gl.getUniformLocation(program, 'u_atmosColor'), atmos.color[0], atmos.color[1], atmos.color[2]);
    gl.uniform1f(gl.getUniformLocation(program, 'u_atmosDensity'), atmos.density);
    gl.uniform1f(gl.getUniformLocation(program, 'u_postProcess'), opts.orbitalPostProcess ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(program, 'u_hexWeight'), opts.width >= 2048 ? 1.0 : 0.45);
    gl.uniform1f(gl.getUniformLocation(program, 'u_showClouds'), allowClouds ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(program, 'u_detailStrength'), detailStrength);
    gl.uniform1i(gl.getUniformLocation(program, 'u_proj'), projToInt(opts.projection));

    const uTileRect = gl.getUniformLocation(program, 'u_tileRect');
    await invoke('export_tiled_start', { width: outW, height: outH });

    const tile2d = document.createElement('canvas');
    const ctx = tile2d.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Falha ao criar canvas 2D de composição por bloco.');

    for (let ty = 0; ty < outH; ty += tileH) {
      const curH = Math.min(tileH, outH - ty);
      for (let tx = 0; tx < outW; tx += tileW) {
        const curW = Math.min(tileW, outW - tx);
        if (glCanvas.width !== curW || glCanvas.height !== curH) {
          glCanvas.width = curW;
          glCanvas.height = curH;
        }
        if (tile2d.width !== curW || tile2d.height !== curH) {
          tile2d.width = curW;
          tile2d.height = curH;
        }

        gl.viewport(0, 0, curW, curH);
        gl.uniform4f(uTileRect, tx / outW, ty / outH, curW / outW, curH / outH);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.finish();

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, curW, curH);
        ctx.drawImage(glCanvas, 0, 0);
        ctx.save();
        ctx.translate(-tx, -ty);
        drawExportOverlay(ctx, outW, outH, opts, params.stats);
        ctx.restore();

        const imgData = ctx.getImageData(0, 0, curW, curH);
        const chunkBytes = new Uint8Array(imgData.data.buffer);
        await invoke('export_tiled_chunk', chunkBytes, {
          headers: {
            'x-tile-x': String(tx),
            'x-tile-y': String(ty),
            'x-tile-w': String(curW),
            'x-tile-h': String(curH),
          },
        });
      }
    }

    return await invoke<string>('export_tiled_finish', {
      filePath,
      format: opts.format,
    });
  } finally {
    gl.deleteTexture(mapTex);
    gl.deleteTexture(cloudTex);
    gl.deleteTexture(detailTex);
    gl.deleteTexture(specularTex);
    gl.deleteTexture(physATex);
    gl.deleteTexture(physBTex);
    gl.deleteTexture(normalTex);
    if (geoAlbedoTex) gl.deleteTexture(geoAlbedoTex);
    if (geoPbrTex) gl.deleteTexture(geoPbrTex);
    gl.deleteProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteBuffer(buf);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
