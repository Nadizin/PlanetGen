import React, { useEffect, useRef, useState, useCallback } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Globe2 } from 'lucide-react';
import type { MapLayer, PlanetStats, ProjectionType, TerritoryInfo } from '../lib/types';
import { forwardProject, inverseProject } from '../lib/projections';
import { fetchRegionTileRgba } from '../lib/api';
import { getLayerLegend } from '../lib/legends';
import { getTerrainDetailTexture } from '../lib/detailTexture';

interface Map2DCanvasProps {
  layerRgba: Uint8Array | null;
  heightmapRgba: Uint8Array | null;
  specularRgba: Uint8Array | null;
  cloudsRgba: Uint8Array | null;
  texWidth: number;
  texHeight: number;
  layer: MapLayer;
  projection: ProjectionType;
  showClouds: boolean;
  showGrid: boolean;
  showLabels: boolean;
  stats: PlanetStats | null;
  focusTarget: { lat: number; lon: number; ts: number } | null;
  pinnedCoord: { lat: number; lon: number } | null;
  onHoverCoord: (coord: { lat: number; lon: number } | null) => void;
  onPinCoord: (coord: { lat: number; lon: number } | null) => void;
  onSwitchTo3D: () => void;
}

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_map;
uniform sampler2D u_clouds;
uniform sampler2D u_tile;
uniform sampler2D u_detail;
uniform sampler2D u_specular;
uniform float u_hasTile;
uniform vec4 u_tileBounds; // lonMin, latMin, lonMax, latMax
uniform float u_showClouds;
uniform float u_detailStrength;
uniform int u_proj; // 0=equirect, 1=robinson, 2=mollweide, 3=mercator, 4=natural_earth
uniform vec2 u_resolution;
uniform vec2 u_center;
uniform float u_zoom;

const float PI = 3.14159265359;
const float MAX_MERC = 2.68190567;

// Returns signed distance-like coverage in [0, 1] for crisp anti-aliased map edges
bool inverseMap(vec2 n, int proj, out vec2 uv, out float edgeAlpha) {
  edgeAlpha = 1.0;
  float pxScale = max(fwidth(n.x), fwidth(n.y));
  if (abs(n.y) > 1.0 + pxScale) return false;

  if (proj == 0) {
    float wx = mod(n.x + 1.0, 2.0);
    if (wx < 0.0) wx += 2.0;
    uv = vec2(wx * 0.5, 0.5 - clamp(n.y, -1.0, 1.0) * 0.5);
    edgeAlpha = 1.0 - smoothstep(1.0 - pxScale, 1.0 + pxScale, abs(n.y));
    return edgeAlpha > 0.005;
  } else if (proj == 3) {
    float y = clamp(n.y, -1.0, 1.0) * MAX_MERC;
    float phi = 2.0 * atan(exp(y)) - PI * 0.5;
    float wx = mod(n.x + 1.0, 2.0);
    if (wx < 0.0) wx += 2.0;
    uv = vec2(wx * 0.5, 0.5 - phi / PI);
    edgeAlpha = 1.0 - smoothstep(1.0 - pxScale, 1.0 + pxScale, abs(n.y));
    return edgeAlpha > 0.005;
  } else if (proj == 2) {
    // Mollweide exact analytical ellipse boundary anti-aliasing
    float d = length(n);
    float fw = max(fwidth(d), 0.0008);
    edgeAlpha = 1.0 - smoothstep(1.0 - fw * 1.15, 1.0 + fw * 1.15, d);
    if (edgeAlpha <= 0.005) return false;
    float ny = clamp(n.y, -0.99999, 0.99999);
    float theta = asin(ny);
    float cosT = max(cos(theta), 0.0001);
    float sinPhi = clamp((2.0 * theta + sin(2.0 * theta)) / PI, -1.0, 1.0);
    float phi = asin(sinPhi);
    float lonNorm = clamp(n.x / cosT, -1.0, 1.0);
    uv = vec2(lonNorm * 0.5 + 0.5, 0.5 - phi / PI);
    return true;
  } else if (proj == 4) {
    // Natural Earth (Planisfério) polynomial inverse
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
    float fw = max(fwidth(sdf), 0.0008);
    edgeAlpha = 1.0 - smoothstep(-fw * 0.8, fw * 1.1, sdf);
    if (edgeAlpha <= 0.005) return false;
    float lonNorm = clamp(n.x / xMax, -1.0, 1.0);
    uv = vec2(lonNorm * 0.5 + 0.5, 0.5 - phi / PI);
    return true;
  } else {
    // Robinson with smooth boundary anti-aliasing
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
    float dx = abs(n.x) - xScale;
    float dy = abs(n.y) - 1.0;
    float sdf = max(dx, dy);
    float fw = max(fwidth(sdf), 0.0008);
    edgeAlpha = 1.0 - smoothstep(-fw * 0.8, fw * 1.1, sdf);
    if (edgeAlpha <= 0.005) return false;
    float lonNorm = clamp(n.x / xScale, -1.0, 1.0);
    float latNorm = sign(n.y) * u;
    uv = vec2(lonNorm * 0.5 + 0.5, 0.5 - latNorm * 0.5);
    return true;
  }
}

vec4 sampleWithLodTile(vec2 uv) {
  vec4 baseCol = texture(u_map, uv);
  if (u_hasTile < 0.5) return baseCol;

  float lon = uv.x * 360.0 - 180.0;
  float lat = 90.0 - uv.y * 180.0;
  float lonMin = u_tileBounds.x;
  float latMin = u_tileBounds.y;
  float lonMax = u_tileBounds.z;
  float latMax = u_tileBounds.w;
  float lonSpan = max(lonMax - lonMin, 0.01);
  float latSpan = max(latMax - latMin, 0.01);

  // Handle antimeridian wrap cleanly
  float relLon = lon - lonMin;
  if (relLon < 0.0) relLon += 360.0;
  if (relLon > lonSpan) {
    float altLon = lon - lonMin - 360.0;
    if (altLon >= 0.0 && altLon <= lonSpan) {
      relLon = altLon;
    } else {
      return baseCol;
    }
  }
  if (lat < latMin || lat > latMax) return baseCol;

  vec2 tuv = vec2(relLon / lonSpan, (latMax - lat) / latSpan);
  vec4 tileCol = texture(u_tile, clamp(tuv, 0.001, 0.999));
  // Subtle feather at tile edges so transition into base texture is invisible
  float ex = min(tuv.x, 1.0 - tuv.x);
  float ey = min(tuv.y, 1.0 - tuv.y);
  float edge = smoothstep(0.0, 0.035, min(ex, ey));
  return mix(baseCol, tileCol, edge);
}

void main() {
  vec2 screenPx = v_uv * u_resolution;
  vec2 halfRes = u_resolution * 0.5;
  float baseHalfW = min(halfRes.x * 0.96, halfRes.y * 1.92);
  float baseHalfH = baseHalfW * 0.5;

  vec2 n = vec2(
    u_center.x + (screenPx.x - halfRes.x) / (baseHalfW * u_zoom),
    u_center.y + (screenPx.y - halfRes.y) / (baseHalfH * u_zoom)
  );

  vec3 bg = vec3(0.058, 0.070, 0.082); // #0f1215 neutral graphite backdrop
  vec2 uv;
  float edgeAlpha;
  if (!inverseMap(n, u_proj, uv, edgeAlpha)) {
    outColor = vec4(bg, 1.0);
    return;
  }

  uv.y = clamp(uv.y, 0.0005, 0.9995);
  vec4 mapCol = sampleWithLodTile(uv);

  // Dual-scale tileable procedural terrain detail splatting (masked off open oceans)
  if (u_detailStrength > 0.01) {
    float rough = texture(u_specular, uv).r; // high (~0.91) on land/ice, low (~0.21) on open water
    float landMask = smoothstep(0.35, 0.72, rough);
    if (landMask > 0.01) {
      vec4 dMacro = texture(u_detail, uv * vec2(26.0, 13.0));
      vec4 dMicro = texture(u_detail, uv * vec2(92.0, 46.0));
      float zoomMix = clamp((u_zoom - 1.0) * 0.25, 0.0, 1.0);

      // Rock crag / organic soil grain
      float grain = mix(dMacro.g - 0.5, (dMacro.g * 0.45 + dMicro.g * 0.55) - 0.5, zoomMix);
      float ridge = mix(dMacro.r, (dMacro.r * 0.4 + dMicro.r * 0.6), zoomMix);
      // Screen-space micro-bump derivative shading along NW sunlight
      float h = mix(dMacro.r, dMicro.a, zoomMix * 0.7);
      float bump = (dFdx(h) * -0.7 + dFdy(h) * 0.7) * 18.0;
      bump = clamp(bump, -0.18, 0.18);

      float shadeMod = 1.0 + (grain * 0.16 + (ridge - 0.5) * 0.14 + bump * 0.55) * u_detailStrength * landMask;
      mapCol.rgb = clamp(mapCol.rgb * shadeMod, 0.0, 1.0);
    }
  }

  if (u_showClouds > 0.5) {
    vec4 cloud = texture(u_clouds, uv);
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
    throw new Error(`Shader error: ${info}`);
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

export const Map2DCanvas: React.FC<Map2DCanvasProps> = ({
  layerRgba,
  heightmapRgba: _heightmapRgba,
  specularRgba,
  cloudsRgba,
  texWidth,
  texHeight,
  layer,
  projection,
  showClouds,
  showGrid,
  showLabels,
  stats,
  focusTarget,
  pinnedCoord,
  onHoverCoord,
  onPinCoord,
  onSwitchTo3D,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);

  const glStateRef = useRef<{
    gl: WebGL2RenderingContext;
    program: WebGLProgram;
    mapTex: WebGLTexture;
    cloudTex: WebGLTexture;
    tileTex: WebGLTexture;
    detailTex: WebGLTexture;
    specularTex: WebGLTexture;
    uMap: WebGLUniformLocation | null;
    uClouds: WebGLUniformLocation | null;
    uTile: WebGLUniformLocation | null;
    uDetail: WebGLUniformLocation | null;
    uSpecular: WebGLUniformLocation | null;
    uHasTile: WebGLUniformLocation | null;
    uTileBounds: WebGLUniformLocation | null;
    uShowClouds: WebGLUniformLocation | null;
    uDetailStrength: WebGLUniformLocation | null;
    uProj: WebGLUniformLocation | null;
    uResolution: WebGLUniformLocation | null;
    uCenter: WebGLUniformLocation | null;
    uZoom: WebGLUniformLocation | null;
  } | null>(null);

  const [view, setView] = useState({ cx: 0, cy: 0, zoom: 1.0 });
  const [lodLabel, setLodLabel] = useState<'LOD 1× Global' | 'LOD 2× Regional' | 'LOD 3× Ultra'>(
    'LOD 1× Global',
  );
  const [lodLoading, setLodLoading] = useState(false);

  const viewRef = useRef(view);
  viewRef.current = view;

  const tileStateRef = useRef<{
    active: boolean;
    bounds: [number, number, number, number];
    reqId: number;
  }>({ active: false, bounds: [-180, -90, 180, 90], reqId: 0 });

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    startCx: number;
    startCy: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, startCx: 0, startCy: 0 });

  const hoverScreenRef = useRef<{ lat: number; lon: number } | null>(null);

  const getScaleParams = useCallback((w: number, h: number) => {
    const baseHalfW = Math.min(w * 0.5 * 0.96, h * 0.5 * 1.92);
    const baseHalfH = baseHalfW * 0.5;
    return { halfW: w * 0.5, halfH: h * 0.5, baseHalfW, baseHalfH };
  }, []);

  const normToScreen = useCallback(
    (nx: number, ny: number, w: number, h: number, v: { cx: number; cy: number; zoom: number }) => {
      const { halfW, halfH, baseHalfW, baseHalfH } = getScaleParams(w, h);
      return {
        x: halfW + (nx - v.cx) * baseHalfW * v.zoom,
        y: halfH - (ny - v.cy) * baseHalfH * v.zoom,
      };
    },
    [getScaleParams],
  );

  const screenToNorm = useCallback(
    (sx: number, sy: number, w: number, h: number, v: { cx: number; cy: number; zoom: number }) => {
      const { halfW, halfH, baseHalfW, baseHalfH } = getScaleParams(w, h);
      return {
        nx: v.cx + (sx - halfW) / (baseHalfW * v.zoom),
        ny: v.cy - (sy - halfH) / (baseHalfH * v.zoom),
      };
    },
    [getScaleParams],
  );

  const renderFrame = useCallback(() => {
    const state = glStateRef.current;
    const glCanvas = glCanvasRef.current;
    const overlay = overlayRef.current;
    const container = containerRef.current;
    if (!state || !glCanvas || !overlay || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = container.clientWidth;
    const cssH = container.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;

    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (glCanvas.width !== pw || glCanvas.height !== ph) {
      glCanvas.width = pw;
      glCanvas.height = ph;
    }
    if (overlay.width !== pw || overlay.height !== ph) {
      overlay.width = pw;
      overlay.height = ph;
    }

    const v = viewRef.current;
    const { gl, program } = state;
    gl.viewport(0, 0, pw, ph);
    gl.useProgram(program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.mapTex);
    gl.uniform1i(state.uMap, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, state.cloudTex);
    gl.uniform1i(state.uClouds, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, state.tileTex);
    gl.uniform1i(state.uTile, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, state.detailTex);
    gl.uniform1i(state.uDetail, 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, state.specularTex);
    gl.uniform1i(state.uSpecular, 4);

    const detailStrength =
      layer === 'satellite'
        ? 1.0
        : layer === 'elevation'
          ? 0.65
          : layer === 'biomes'
            ? 0.52
            : layer === 'atlas'
              ? 0.25
              : 0.0;
    gl.uniform1f(state.uDetailStrength, detailStrength);

    const ts = tileStateRef.current;
    gl.uniform1f(state.uHasTile, ts.active ? 1.0 : 0.0);
    gl.uniform4f(state.uTileBounds, ts.bounds[0], ts.bounds[1], ts.bounds[2], ts.bounds[3]);

    const allowClouds =
      showClouds && layer !== 'infrared' && layer !== 'tectonics' && layer !== 'territories';
    gl.uniform1f(state.uShowClouds, allowClouds ? 1.0 : 0.0);
    gl.uniform1i(state.uProj, projToInt(projection));
    gl.uniform2f(state.uResolution, pw, ph);
    gl.uniform2f(state.uCenter, v.cx, v.cy);
    gl.uniform1f(state.uZoom, v.zoom);

    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2D Cartographic overlay
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // 1. Graticule Grid (adaptive step with zoom)
    if (showGrid) {
      const step = v.zoom >= 4.0 ? 10 : v.zoom >= 2.2 ? 15 : 30;
      ctx.strokeStyle =
        layer === 'territories' || layer === 'tectonics'
          ? 'rgba(230, 235, 241, 0.14)'
          : 'rgba(230, 235, 241, 0.16)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();

      for (let lat = -90 + step; lat <= 90 - step; lat += step) {
        if (projection === 'mercator' && Math.abs(lat) > 82) continue;
        let first = true;
        for (let lon = -180; lon <= 180; lon += 4) {
          const n = forwardProject(lat, lon, projection);
          if (!n) continue;
          const s = normToScreen(n.nx, n.ny, cssW, cssH, v);
          if (first) {
            ctx.moveTo(s.x, s.y);
            first = false;
          } else {
            ctx.lineTo(s.x, s.y);
          }
        }
      }

      for (let lon = -180; lon <= 180; lon += step) {
        let first = true;
        const maxLat = projection === 'mercator' ? 82 : 90;
        for (let lat = -maxLat; lat <= maxLat; lat += 3) {
          const n = forwardProject(lat, lon, projection);
          if (!n) continue;
          const s = normToScreen(n.nx, n.ny, cssW, cssH, v);
          if (first) {
            ctx.moveTo(s.x, s.y);
            first = false;
          } else {
            ctx.lineTo(s.x, s.y);
          }
        }
      }
      ctx.stroke();

      ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
      ctx.font = '10px ui-monospace, "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      const labelStep = v.zoom >= 3.2 ? 15 : 30;
      for (let lon = -150; lon <= 150; lon += labelStep) {
        if (lon === 0) continue;
        const n = forwardProject(0, lon, projection);
        if (!n) continue;
        const s = normToScreen(n.nx, n.ny, cssW, cssH, v);
        if (s.x > 30 && s.x < cssW - 30 && s.y > 20 && s.y < cssH - 20) {
          ctx.fillText(`${Math.abs(lon)}°${lon > 0 ? 'L' : 'O'}`, s.x, s.y - 4);
        }
      }
      ctx.textAlign = 'left';
      for (let lat = -60; lat <= 60; lat += labelStep) {
        if (lat === 0) continue;
        const n = forwardProject(lat, 0, projection);
        if (!n) continue;
        const s = normToScreen(n.nx, n.ny, cssW, cssH, v);
        if (s.x > 30 && s.x < cssW - 30 && s.y > 20 && s.y < cssH - 20) {
          ctx.fillText(`${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}`, s.x + 4, s.y + 3);
        }
      }
    }

    // 2. Crisp cartographic border outline for Mollweide, Robinson & Natural Earth
    if (projection === 'robinson' || projection === 'mollweide' || projection === 'natural_earth') {
      ctx.strokeStyle = 'rgba(149, 160, 174, 0.42)';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      let first = true;
      for (let lat = -90; lat <= 90; lat += 2) {
        const n = forwardProject(lat, 180, projection)!;
        const s = normToScreen(n.nx, n.ny, cssW, cssH, v);
        if (first) {
          ctx.moveTo(s.x, s.y);
          first = false;
        } else {
          ctx.lineTo(s.x, s.y);
        }
      }
      for (let lat = 90; lat >= -90; lat -= 2) {
        const n = forwardProject(lat, -180, projection)!;
        const s = normToScreen(n.nx, n.ny, cssW, cssH, v);
        ctx.lineTo(s.x, s.y);
      }
      ctx.closePath();
      ctx.stroke();
    }

    // 3. Progressive Territory & City Labels by Zoom
    if (
      showLabels &&
      stats &&
      stats.territories.length > 0 &&
      (layer === 'territories' ||
        layer === 'satellite' ||
        layer === 'biomes' ||
        layer === 'elevation' ||
        layer === 'atlas')
    ) {
      const placed: { x: number; y: number; w: number; h: number }[] = [];
      const wrapOffsets =
        projection === 'equirectangular' || projection === 'mercator' ? [-2, 0, 2] : [0];
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const drawTerritory = (t: TerritoryInfo, ox: number) => {
        const n = forwardProject(t.capitalLat, t.capitalLon, projection);
        if (!n) return;
        const s = normToScreen(n.nx + ox, n.ny, cssW, cssH, v);
        if (s.x < -60 || s.x > cssW + 60 || s.y < -20 || s.y > cssH + 20) return;

        const fontSize = Math.round(Math.max(10, Math.min(13, 9.5 + v.zoom * 0.65)));
        ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
        const textW = ctx.measureText(t.name).width;
        const box = {
          x: s.x - textW / 2 - 4,
          y: s.y - fontSize - 8,
          w: textW + 8,
          h: fontSize + 6,
        };
        const overlaps = placed.some(
          (p) => box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y,
        );

        ctx.fillStyle = '#e6ebf1';
        ctx.strokeStyle = 'rgba(15, 18, 21, 0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (!overlaps || layer === 'territories' || v.zoom >= 2.2) {
          placed.push(box);
          ctx.lineWidth = 3.0;
          ctx.strokeStyle = 'rgba(15, 18, 21, 0.88)';
          ctx.strokeText(t.name, s.x, s.y - 10);
          ctx.fillStyle = '#f2f5f8';
          ctx.fillText(t.name, s.x, s.y - 10);
        }
      };

      for (const t of stats.territories) {
        for (const ox of wrapOffsets) drawTerritory(t, ox);
      }

      // Secondary cities appear when zoomed in
      if (v.zoom >= 2.0 && stats.cities && stats.cities.length > 0) {
        const maxTier = v.zoom >= 3.8 ? 3 : 2;
        for (const c of stats.cities) {
          if (c.tier === 1 || c.tier > maxTier) continue;
          const n = forwardProject(c.lat, c.lon, projection);
          if (!n) continue;
          for (const ox of wrapOffsets) {
            const s = normToScreen(n.nx + ox, n.ny, cssW, cssH, v);
            if (s.x < 10 || s.x > cssW - 10 || s.y < 10 || s.y > cssH - 10) continue;
            const fs = c.tier === 2 ? 10 : 9;
            ctx.font = `500 ${fs}px system-ui, -apple-system, sans-serif`;
            const tw = ctx.measureText(c.name).width;
            const box = { x: s.x - tw / 2 - 2, y: s.y - fs - 5, w: tw + 4, h: fs + 4 };
            const overlaps = placed.some(
              (p) =>
                box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y,
            );
            if (overlaps) continue;
            placed.push(box);

            const sq = c.tier === 2 ? 3.5 : 2.5;
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(s.x - sq / 2, s.y - sq / 2, sq, sq);
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = 'rgba(15, 18, 21, 0.85)';
            ctx.strokeText(c.name, s.x, s.y - 7);
            ctx.fillStyle = '#cbd5e1';
            ctx.fillText(c.name, s.x, s.y - 7);
          }
        }
      }
    }

    // 3b. Active Volcanic Hotspot Markers on Tectonics & Infrared layers
    if (
      (layer === 'tectonics' || layer === 'infrared') &&
      stats &&
      stats.hotspots &&
      stats.hotspots.length > 0
    ) {
      const wrapOffsets =
        projection === 'equirectangular' || projection === 'mercator' ? [-2, 0, 2] : [0];
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const hs of stats.hotspots) {
        const n = forwardProject(hs.lat, hs.lon, projection);
        if (!n) continue;
        for (const ox of wrapOffsets) {
          const s = normToScreen(n.nx + ox, n.ny, cssW, cssH, v);
          if (s.x < -12 || s.x > cssW + 12 || s.y < -12 || s.y > cssH + 12) continue;

          ctx.fillStyle = '#f59e0b';
          ctx.strokeStyle = '#0f1215';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y - 5.2);
          ctx.lineTo(s.x + 4.8, s.y + 3.8);
          ctx.lineTo(s.x - 4.8, s.y + 3.8);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          if (showLabels) {
            ctx.font = '600 10px system-ui, -apple-system, sans-serif';
            ctx.lineWidth = 2.6;
            ctx.strokeStyle = 'rgba(15, 18, 21, 0.88)';
            ctx.strokeText(hs.name, s.x + 7, s.y);
            ctx.fillStyle = '#fde68a';
            ctx.fillText(hs.name, s.x + 7, s.y);
          }
        }
      }
    }

    // 4. Hover / Pinned Coordinate Markers
    const drawMarker = (coord: { lat: number; lon: number }, pinned: boolean) => {
      const n = forwardProject(coord.lat, coord.lon, projection);
      if (!n) return;
      const s = normToScreen(n.nx, n.ny, cssW, cssH, v);
      if (s.x < -10 || s.x > cssW + 10 || s.y < -10 || s.y > cssH + 10) return;
      ctx.strokeStyle = pinned ? '#4f8cc9' : 'rgba(230, 235, 241, 0.72)';
      ctx.lineWidth = pinned ? 1.8 : 1.1;
      ctx.beginPath();
      ctx.arc(s.x, s.y, pinned ? 7 : 5, 0, Math.PI * 2);
      ctx.stroke();
      if (pinned) {
        ctx.fillStyle = '#4f8cc9';
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    if (hoverScreenRef.current) drawMarker(hoverScreenRef.current, false);
    if (pinnedCoord) drawMarker(pinnedCoord, true);
  }, [layer, projection, showClouds, showGrid, showLabels, stats, normToScreen, pinnedCoord]);

  // Initialize WebGL2
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: false });
    if (!gl) return;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.useProgram(program);

    const verts = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const makeTex = (wrapS: number) => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const empty = new Uint8Array([15, 18, 21, 255]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, empty);
      return tex;
    };

    const mapTex = makeTex(gl.REPEAT);
    const cloudTex = makeTex(gl.REPEAT);
    const tileTex = makeTex(gl.CLAMP_TO_EDGE);
    const specularTex = makeTex(gl.REPEAT);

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

    glStateRef.current = {
      gl,
      program,
      mapTex,
      cloudTex,
      tileTex,
      detailTex,
      specularTex,
      uMap: gl.getUniformLocation(program, 'u_map'),
      uClouds: gl.getUniformLocation(program, 'u_clouds'),
      uTile: gl.getUniformLocation(program, 'u_tile'),
      uDetail: gl.getUniformLocation(program, 'u_detail'),
      uSpecular: gl.getUniformLocation(program, 'u_specular'),
      uHasTile: gl.getUniformLocation(program, 'u_hasTile'),
      uTileBounds: gl.getUniformLocation(program, 'u_tileBounds'),
      uShowClouds: gl.getUniformLocation(program, 'u_showClouds'),
      uDetailStrength: gl.getUniformLocation(program, 'u_detailStrength'),
      uProj: gl.getUniformLocation(program, 'u_proj'),
      uResolution: gl.getUniformLocation(program, 'u_resolution'),
      uCenter: gl.getUniformLocation(program, 'u_center'),
      uZoom: gl.getUniformLocation(program, 'u_zoom'),
    };

    const ro = new ResizeObserver(() => renderFrame());
    if (containerRef.current) ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      gl.deleteTexture(mapTex);
      gl.deleteTexture(cloudTex);
      gl.deleteTexture(tileTex);
      gl.deleteTexture(detailTex);
      gl.deleteTexture(specularTex);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteBuffer(buf);
      glStateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Upload base layer texture (and clear stale regional tile when planet/layer changes)
  useEffect(() => {
    const state = glStateRef.current;
    if (!state || !layerRgba || texWidth <= 0 || texHeight <= 0) return;
    tileStateRef.current.active = false;
    tileStateRef.current.reqId += 1;
    const { gl, mapTex } = state;
    gl.bindTexture(gl.TEXTURE_2D, mapTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      texWidth,
      texHeight,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      layerRgba,
    );
    renderFrame();
  }, [layerRgba, texWidth, texHeight, renderFrame]);

  // Upload clouds & specular land-mask textures
  useEffect(() => {
    const state = glStateRef.current;
    if (!state || !specularRgba || texWidth <= 0 || texHeight <= 0) return;
    const { gl, specularTex } = state;
    gl.bindTexture(gl.TEXTURE_2D, specularTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      texWidth,
      texHeight,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      specularRgba,
    );
    renderFrame();
  }, [specularRgba, texWidth, texHeight, renderFrame]);

  useEffect(() => {
    const state = glStateRef.current;
    if (!state || !cloudsRgba || texWidth <= 0 || texHeight <= 0) return;
    const { gl, cloudTex } = state;
    gl.bindTexture(gl.TEXTURE_2D, cloudTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      texWidth,
      texHeight,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      cloudsRgba,
    );
    renderFrame();
  }, [cloudsRgba, texWidth, texHeight, renderFrame]);

  // Adaptive Zoom-LOD Regional Tile Controller
  useEffect(() => {
    if (!stats || !layerRgba) return;

    if (view.zoom < 1.65) {
      if (tileStateRef.current.active) {
        tileStateRef.current.active = false;
        tileStateRef.current.reqId += 1;
        renderFrame();
      }
      setLodLabel('LOD 1× Global');
      setLodLoading(false);
      return;
    }

    if (view.zoom < 1.85) {
      return;
    }

    const isUltra = view.zoom > 3.6;
    setLodLabel(isUltra ? 'LOD 3× Ultra' : 'LOD 2× Regional');

    const timer = window.setTimeout(async () => {
      const container = containerRef.current;
      const state = glStateRef.current;
      if (!container || !state) return;

      const cssW = container.clientWidth;
      const cssH = container.clientHeight;
      if (cssW <= 0 || cssH <= 0) return;

      // Sample viewport bounds in (lat, lon)
      let latMin = 90;
      let latMax = -90;
      let lonMin = 180;
      let lonMax = -180;
      const lons: number[] = [];

      const samples = 5;
      for (let iy = 0; iy < samples; iy++) {
        for (let ix = 0; ix < samples; ix++) {
          const sx = (ix / (samples - 1)) * cssW;
          const sy = (iy / (samples - 1)) * cssH;
          const n = screenToNorm(sx, sy, cssW, cssH, viewRef.current);
          const ll = inverseProject(n.nx, n.ny, projection);
          if (!ll) continue;
          if (ll.lat < latMin) latMin = ll.lat;
          if (ll.lat > latMax) latMax = ll.lat;
          lons.push(ll.lon);
        }
      }
      if (lons.length === 0) return;

      // Detect antimeridian wrap cleanly
      const rawMin = Math.min(...lons);
      const rawMax = Math.max(...lons);
      if (rawMax - rawMin > 220) {
        const shifted = lons.map((l) => (l < 0 ? l + 360 : l));
        lonMin = Math.min(...shifted);
        lonMax = Math.max(...shifted);
      } else {
        lonMin = rawMin;
        lonMax = rawMax;
      }

      // Add 15% pan cushion around visible region
      const latPad = Math.max(4, (latMax - latMin) * 0.15);
      const lonPad = Math.max(6, (lonMax - lonMin) * 0.15);
      latMin = Math.max(-89.9, latMin - latPad);
      latMax = Math.min(89.9, latMax + latPad);
      lonMin = lonMin - lonPad;
      lonMax = Math.min(lonMin + 359, lonMax + lonPad);

      const tileWidth = isUltra ? 1024 : 768;
      const tileHeight = isUltra ? 640 : 512;
      const reqId = ++tileStateRef.current.reqId;

      setLodLoading(true);
      try {
        const bytes = await fetchRegionTileRgba({
          layer,
          latMin,
          latMax,
          lonMin,
          lonMax,
          tileWidth,
          tileHeight,
          zoom: viewRef.current.zoom,
        });
        if (reqId !== tileStateRef.current.reqId || !glStateRef.current) return;

        const { gl, tileTex } = glStateRef.current;
        gl.bindTexture(gl.TEXTURE_2D, tileTex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          tileWidth,
          tileHeight,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          bytes,
        );
        tileStateRef.current.bounds = [lonMin, latMin, lonMax, latMax];
        tileStateRef.current.active = true;
        renderFrame();
      } catch {
        // leave base texture visible on transient tile failure
      } finally {
        if (reqId === tileStateRef.current.reqId) setLodLoading(false);
      }
    }, 110);

    return () => window.clearTimeout(timer);
  }, [view, layer, projection, stats, layerRgba, screenToNorm, renderFrame]);

  useEffect(() => {
    renderFrame();
  }, [view, projection, showClouds, showGrid, showLabels, stats, pinnedCoord, layer, renderFrame]);

  useEffect(() => {
    if (!focusTarget) return;
    const n = forwardProject(focusTarget.lat, focusTarget.lon, projection);
    if (!n) return;
    setView({
      cx: n.nx,
      cy: n.ny,
      zoom: Math.max(viewRef.current.zoom, 2.8),
    });
    onPinCoord({ lat: focusTarget.lat, lon: focusTarget.lon });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      startCx: view.cx,
      startCy: view.cy,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 3) dragRef.current.moved = true;
      const { baseHalfW, baseHalfH } = getScaleParams(rect.width, rect.height);
      const z = viewRef.current.zoom;
      let nextCx = dragRef.current.startCx - dx / (baseHalfW * z);
      const nextCy = Math.max(-1.05, Math.min(1.05, dragRef.current.startCy + dy / (baseHalfH * z)));
      if (projection === 'equirectangular' || projection === 'mercator') {
        nextCx = (((nextCx + 1) % 2) + 2) % 2 - 1;
      } else {
        nextCx = Math.max(-1.1, Math.min(1.1, nextCx));
      }
      setView({ cx: nextCx, cy: nextCy, zoom: z });
      return;
    }

    const n = screenToNorm(sx, sy, rect.width, rect.height, viewRef.current);
    const ll = inverseProject(n.nx, n.ny, projection);
    hoverScreenRef.current = ll;
    onHoverCoord(ll);
    renderFrame();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasDrag = dragRef.current.moved;
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (!wasDrag) {
      const rect = e.currentTarget.getBoundingClientRect();
      const n = screenToNorm(
        e.clientX - rect.left,
        e.clientY - rect.top,
        rect.width,
        rect.height,
        viewRef.current,
      );
      const ll = inverseProject(n.nx, n.ny, projection);
      onPinCoord(ll);
    }
  };

  const handlePointerLeave = () => {
    if (!dragRef.current.active) {
      hoverScreenRef.current = null;
      onHoverCoord(null);
      renderFrame();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const oldV = viewRef.current;
    const before = screenToNorm(sx, sy, rect.width, rect.height, oldV);

    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    const nextZoom = Math.max(0.85, Math.min(12.0, oldV.zoom * factor));
    const { halfW, halfH, baseHalfW, baseHalfH } = getScaleParams(rect.width, rect.height);
    let nextCx = before.nx - (sx - halfW) / (baseHalfW * nextZoom);
    const nextCy = Math.max(
      -1.05,
      Math.min(1.05, before.ny + (sy - halfH) / (baseHalfH * nextZoom)),
    );
    if (projection === 'equirectangular' || projection === 'mercator') {
      nextCx = (((nextCx + 1) % 2) + 2) % 2 - 1;
    } else {
      nextCx = Math.max(-1.1, Math.min(1.1, nextCx));
    }
    setView({ cx: nextCx, cy: nextCy, zoom: nextZoom });
  };

  const legend = getLayerLegend(layer, stats);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-[#0f1215]">
      <canvas ref={glCanvasRef} className="absolute inset-0 h-full w-full" />
      <canvas
        ref={overlayRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onWheel={handleWheel}
        className="absolute inset-0 h-full w-full cursor-crosshair"
        aria-label="Mapa planetário 2D interativo"
      />

      {/* Quick jump to 3D Planet */}
      <button
        onClick={onSwitchTo3D}
        className="absolute top-3 left-3 flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#15191e]/95 hover:bg-[#1c2128] border border-[#2a313b] hover:border-[#4f8cc9]/60 text-xs font-medium text-[#e6ebf1] shadow-lg transition-colors"
      >
        <Globe2 className="w-3.5 h-3.5 text-[#4f8cc9]" />
        Visualizar em Planeta 3D
      </button>

      {/* Zoom Controls + Adaptive LOD Readout */}
      <div className="absolute top-3 right-3 flex flex-col gap-1 bg-[#15191e]/95 border border-[#2a313b] rounded p-1 shadow-lg">
        <button
          onClick={() => setView((v) => ({ ...v, zoom: Math.min(12, v.zoom * 1.35) }))}
          className="p-1.5 rounded-sm hover:bg-[#1c2128] text-[#e6ebf1] transition-colors"
          title="Aproximar"
          aria-label="Aproximar mapa"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          onClick={() => setView((v) => ({ ...v, zoom: Math.max(0.85, v.zoom / 1.35) }))}
          className="p-1.5 rounded-sm hover:bg-[#1c2128] text-[#e6ebf1] transition-colors"
          title="Afastar"
          aria-label="Afastar mapa"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          onClick={() => setView({ cx: 0, cy: 0, zoom: 1.0 })}
          className="p-1.5 rounded-sm hover:bg-[#1c2128] text-[#e6ebf1] transition-colors"
          title="Resetar visualização"
          aria-label="Resetar visualização"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
        <div className="text-[10px] text-center text-[#95a0ae] font-mono-data py-0.5 border-t border-[#2a313b]">
          {view.zoom.toFixed(1)}×
        </div>
      </div>

      {/* Compact LOD badge */}
      <div className="absolute top-3 right-14 bg-[#15191e]/92 border border-[#2a313b] rounded px-2 py-1 text-[10px] font-mono-data text-[#95a0ae] shadow-lg pointer-events-none">
        {lodLoading ? 'Refinando região...' : lodLabel}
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
