import type { PlanetClass } from './types';

export function planetClassToInt(cls: PlanetClass | undefined): number {
  switch (cls) {
    case 'earth':
      return 0;
    case 'terraformed':
      return 1;
    case 'oceanic':
      return 2;
    case 'supercontinent':
      return 3;
    case 'cold_habitable':
      return 4;
    case 'mars_terraformed':
      return 5;
    case 'arid':
      return 6;
    case 'volcanic':
      return 7;
    case 'frozen':
      return 8;
    case 'barren':
      return 9;
    case 'toxic':
      return 10;
    default:
      return 1;
  }
}

export function getAtmosphereVisual(
  cls: PlanetClass | undefined,
  pressureAtm: number | undefined,
): { color: [number, number, number]; density: number } {
  if (cls === 'barren') {
    return { color: [0, 0, 0], density: 0 };
  }
  const p = Math.max(0, pressureAtm ?? 1.0);
  if (p < 0.01) {
    return { color: [0, 0, 0], density: 0 };
  }
  const pFactor = Math.min(1.5, Math.max(0.18, Math.pow(p, 0.35)));
  switch (cls) {
    case 'earth':
    case 'terraformed':
    case 'oceanic':
    case 'supercontinent':
      return { color: [0.43, 0.66, 0.90], density: Math.min(1.0, 0.62 * pFactor) };
    case 'cold_habitable':
      return { color: [0.55, 0.72, 0.87], density: Math.min(1.0, 0.58 * pFactor) };
    case 'mars_terraformed':
      return { color: [0.62, 0.72, 0.81], density: Math.min(0.8, 0.42 * pFactor) };
    case 'arid':
      return { color: [0.79, 0.62, 0.40], density: Math.min(0.85, 0.40 * pFactor) };
    case 'frozen':
      return { color: [0.68, 0.79, 0.88], density: Math.min(0.75, 0.38 * pFactor) };
    case 'volcanic':
      return { color: [0.78, 0.46, 0.28], density: Math.min(0.95, 0.54 * pFactor) };
    case 'toxic':
      return { color: [0.71, 0.72, 0.45], density: Math.min(1.0, 0.78 * pFactor) };
    default:
      return { color: [0.43, 0.66, 0.90], density: Math.min(1.0, 0.55 * pFactor) };
  }
}

/**
 * Shared GLSL3 geological PBR splatting library used by both Map2DCanvas (WebGL2)
 * and Globe3DCanvas (Three.js GLSL3 ShaderMaterial).
 *
 * Atlas layer layout (512x512 x 8):
 *   0 = leafy_grass       (Forest canopy)
 *   1 = aerial_grass_rock (Sedimentary plain / soil)
 *   2 = aerial_sand       (Aeolian dunes)
 *   3 = rocky_terrain_02  (Stratified alpine rock)
 *   4 = mud_cracked_dry_03(Fractured basalt / volcanic crust)
 *   5 = snow_field_aerial (Fractured glacial ice / snow)
 *   6 = aerial_ground_rock(Cratered regolith)
 *   7 = aerial_beach_02   (Coastal sediment / fluid bed)
 */
export const PLANET_SURFACE_GLSL = `
struct MatSample {
  vec3 albedo;
  float height;
  vec2 nxy;
  float rough;
  float ao;
};

struct SurfaceEval {
  vec3 albedo;
  vec2 microNxy;
  float roughness;
  float ao;
  vec3 emissive;
  float isWater;
  float iceMask;
};

float decodeElev(float r) {
  if (r < 0.5) {
    float t = clamp((0.5 - r) * 2.0, 0.0, 1.0);
    return -t * t * 7000.0;
  }
  float t = clamp((r - 0.5) * 2.0, 0.0, 1.0);
  return t * t * 9000.0;
}

vec3 blackbodyLava(float t) {
  float x = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.08, 0.01, 0.005);
  vec3 c1 = vec3(0.85, 0.14, 0.02);
  vec3 c2 = vec3(1.15, 0.48, 0.06);
  vec3 c3 = vec3(1.35, 1.02, 0.42);
  if (x < 0.35) return mix(c0, c1, x / 0.35);
  if (x < 0.72) return mix(c1, c2, (x - 0.35) / 0.37);
  return mix(c2, c3, (x - 0.72) / 0.28);
}

vec3 acesFilmic(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec2 pgHash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453123);
}

vec2 pgRotUv(vec2 uv, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
}

MatSample sampleMatSimple(
  sampler2DArray albArr,
  sampler2DArray pbrArr,
  int id,
  vec2 uv,
  vec2 ddx,
  vec2 ddy
) {
  vec4 ah = textureGrad(albArr, vec3(uv, float(id)), ddx, ddy);
  vec4 nr = textureGrad(pbrArr, vec3(uv, float(id)), ddx, ddy);
  MatSample m;
  m.albedo = ah.rgb;
  m.height = ah.a;
  m.nxy = nr.xy * 2.0 - 1.0;
  m.rough = nr.z;
  m.ao = mix(0.45, 1.0, nr.w);
  return m;
}

// Stochastic 3-corner simplex hex-tiling with height-weighted blend and explicit textureGrad
MatSample sampleMatHex(
  sampler2DArray albArr,
  sampler2DArray pbrArr,
  int id,
  vec2 uv,
  vec2 ddx,
  vec2 ddy
) {
  const float K1 = 0.366025404; // (sqrt(3)-1)/2
  const float K2 = 0.211324865; // (3-sqrt(3))/6
  vec2 st = uv * 1.15;
  vec2 i = floor(st + (st.x + st.y) * K1);
  vec2 a = st - i + (i.x + i.y) * K2;
  vec2 o = (a.x > a.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 b = a - o + K2;
  vec2 c = a - 1.0 + 2.0 * K2;

  vec3 w = max(vec3(0.5 - dot(a, a), 0.5 - dot(b, b), 0.5 - dot(c, c)), 0.0);
  w = w * w * w;

  vec2 h1 = pgHash22(i);
  vec2 h2 = pgHash22(i + o);
  vec2 h3 = pgHash22(i + 1.0);

  vec2 uv1 = pgRotUv(uv, h1.x * 6.283185) + h1;
  vec2 uv2 = pgRotUv(uv, h2.x * 6.283185) + h2;
  vec2 uv3 = pgRotUv(uv, h3.x * 6.283185) + h3;

  MatSample s1 = sampleMatSimple(albArr, pbrArr, id, uv1, ddx, ddy);
  MatSample s2 = sampleMatSimple(albArr, pbrArr, id, uv2, ddx, ddy);
  MatSample s3 = sampleMatSimple(albArr, pbrArr, id, uv3, ddx, ddy);

  vec3 hw = w * (0.28 + vec3(s1.height, s2.height, s3.height));
  hw /= max(hw.x + hw.y + hw.z, 1e-4);

  MatSample outM;
  outM.albedo = s1.albedo * hw.x + s2.albedo * hw.y + s3.albedo * hw.z;
  outM.height = s1.height * hw.x + s2.height * hw.y + s3.height * hw.z;
  outM.nxy = s1.nxy * hw.x + s2.nxy * hw.y + s3.nxy * hw.z;
  outM.rough = s1.rough * hw.x + s2.rough * hw.y + s3.rough * hw.z;
  outM.ao = s1.ao * hw.x + s2.ao * hw.y + s3.ao * hw.z;
  return outM;
}

MatSample sampleMatAdaptive(
  sampler2DArray albArr,
  sampler2DArray pbrArr,
  int id,
  vec2 uv,
  vec2 ddx,
  vec2 ddy,
  float hexWeight
) {
  if (hexWeight < 0.04) {
    return sampleMatSimple(albArr, pbrArr, id, uv, ddx, ddy);
  }
  if (hexWeight > 0.96) {
    return sampleMatHex(albArr, pbrArr, id, uv, ddx, ddy);
  }
  MatSample a = sampleMatSimple(albArr, pbrArr, id, uv, ddx, ddy);
  MatSample b = sampleMatHex(albArr, pbrArr, id, uv, ddx, ddy);
  MatSample outM;
  outM.albedo = mix(a.albedo, b.albedo, hexWeight);
  outM.height = mix(a.height, b.height, hexWeight);
  outM.nxy = mix(a.nxy, b.nxy, hexWeight);
  outM.rough = mix(a.rough, b.rough, hexWeight);
  outM.ao = mix(a.ao, b.ao, hexWeight);
  return outM;
}

vec3 tintPhoto(vec3 photoRgb, vec3 targetColor, float strength) {
  float lum = dot(photoRgb, vec3(0.2126, 0.7152, 0.0722));
  // Preserve photographic micro-contrast around neutral mid-tone (~0.56)
  float contrast = clamp(0.92 + (lum - 0.56) * 1.10, 0.32, 1.42);
  vec3 tinted = targetColor * contrast;
  return mix(photoRgb * targetColor * 1.38, tinted, strength);
}

MatSample blendTop2(MatSample a, MatSample b, float t) {
  float w = clamp(t, 0.0, 1.0);
  // Gentle height-aware seam break without crushing smooth biome transitions
  float hBias = (b.height - a.height) * 0.14;
  float hw = smoothstep(0.04, 0.96, clamp(w + hBias * (w * (1.0 - w) * 4.0), 0.0, 1.0));
  MatSample o;
  o.albedo = mix(a.albedo, b.albedo, hw);
  o.height = mix(a.height, b.height, hw);
  o.nxy = mix(a.nxy, b.nxy, hw);
  o.rough = mix(a.rough, b.rough, hw);
  o.ao = mix(a.ao, b.ao, hw);
  return o;
}

SurfaceEval evaluatePlanetSurface(
  int planetClass,
  vec4 physA,
  vec4 physB,
  sampler2DArray albArr,
  sampler2DArray pbrArr,
  vec2 matUv,
  vec2 matDdx,
  vec2 matDdy,
  float hexWeight
) {
  float elev = decodeElev(physA.r);
  float temp = physA.g * 180.0 - 90.0;
  float moist = physA.b;
  float rockExp = physA.a;
  float volc = physB.r;
  float riverOrPlume = physB.g;
  float iceMask = physB.b;
  float erosionOrShelf = physB.a;

  SurfaceEval res;
  res.emissive = vec3(0.0);
  res.isWater = 0.0;
  res.iceMask = iceMask;

  bool hasWater = (planetClass <= 6);

  // Exotic / uninhabited worlds
  if (planetClass == 9) {
    // Barren cratered rocky world (no atmosphere, matte regolith)
    MatSample reg = sampleMatAdaptive(albArr, pbrArr, 6, matUv, matDdx, matDdy, hexWeight);
    MatSample rok = sampleMatAdaptive(albArr, pbrArr, 3, matUv, matDdx, matDdy, hexWeight);
    float w = smoothstep(0.28, 0.78, rockExp);
    MatSample m = blendTop2(reg, rok, w);
    float elevTone = smoothstep(-2500.0, 4800.0, elev);
    vec3 tint = mix(vec3(0.36, 0.34, 0.32), vec3(0.62, 0.59, 0.55), elevTone);
    res.albedo = tintPhoto(m.albedo, tint, 0.72);
    res.microNxy = m.nxy * 1.15;
    res.roughness = clamp(0.84 + m.rough * 0.16, 0.80, 0.99);
    res.ao = m.ao * (1.0 - erosionOrShelf * 0.18);
    return res;
  }

  if (planetClass == 7) {
    // Volcanic world: fractured basalt + glowing blackbody lava fissures & pools
    MatSample bas = sampleMatAdaptive(albArr, pbrArr, 4, matUv, matDdx, matDdy, hexWeight);
    float crack = smoothstep(0.46, 0.12, bas.height);
    // Lava occupies volcanic basins and fissures, not every submerged pixel.
    float lavaPool = smoothstep(0.70, 0.94, volc) * smoothstep(220.0, -180.0, elev);
    float activeMask = clamp(max(lavaPool * (0.3 + crack * 0.7), smoothstep(0.60, 0.92, volc) * crack), 0.0, 1.0);
    float heat = clamp(max(lavaPool * (0.48 + (1.0 - bas.height) * 0.42), volc * crack * 0.82), 0.0, 1.0);

    vec3 basaltCol = tintPhoto(bas.albedo, mix(vec3(0.14, 0.12, 0.11), vec3(0.32, 0.24, 0.20), smoothstep(0.2, 0.9, rockExp)), 0.68);
    vec3 lavaCol = blackbodyLava(heat);
    res.albedo = mix(basaltCol, lavaCol * 0.35, activeMask);
    res.emissive = lavaCol * activeMask * 1.45;
    res.microNxy = bas.nxy * (1.2 - lavaPool * 0.9);
    res.roughness = mix(clamp(0.72 + bas.rough * 0.22, 0.62, 0.96), 0.34, lavaPool);
    res.ao = mix(bas.ao, 1.0, activeMask);
    return res;
  }

  if (planetClass == 10) {
    // Toxic greenhouse world: sulfuric pools + cracked ochre/olive crusts
    if (elev < 0.0) {
      MatSample bed = sampleMatAdaptive(albArr, pbrArr, 7, matUv, matDdx, matDdy, hexWeight * 0.5);
      float d = smoothstep(-3200.0, 0.0, elev);
      vec3 pool = mix(vec3(0.28, 0.32, 0.09), vec3(0.58, 0.60, 0.18), d);
      res.albedo = tintPhoto(bed.albedo, pool, 0.78);
      res.microNxy = bed.nxy * 0.25;
      res.roughness = 0.22;
      res.ao = 1.0;
      res.isWater = 0.75;
      return res;
    }
    MatSample bas = sampleMatAdaptive(albArr, pbrArr, 4, matUv, matDdx, matDdy, hexWeight);
    MatSample rok = sampleMatAdaptive(albArr, pbrArr, 3, matUv, matDdx, matDdy, hexWeight);
    MatSample m = blendTop2(bas, rok, smoothstep(0.32, 0.80, rockExp));
    vec3 t = mix(vec3(0.45, 0.41, 0.22), vec3(0.28, 0.26, 0.18), smoothstep(1800.0, 4200.0, elev));
    res.albedo = tintPhoto(m.albedo, t, 0.74);
    res.microNxy = m.nxy * 0.95;
    res.roughness = clamp(0.68 + m.rough * 0.26, 0.62, 0.95);
    res.ao = m.ao;
    return res;
  }

  if (planetClass == 8) {
    // Frozen glacial world: fractured ice + cyan crevasses + exposed dark rock cliffs
    MatSample ice = sampleMatAdaptive(albArr, pbrArr, 5, matUv, matDdx, matDdy, hexWeight);
    float crevasse = smoothstep(0.48, 0.16, ice.height);
    vec3 iceTint = mix(vec3(0.62, 0.76, 0.88), vec3(0.88, 0.93, 0.97), smoothstep(-38.0, -4.0, temp));
    vec3 col = tintPhoto(ice.albedo, iceTint, 0.65);
    col = mix(col, vec3(0.24, 0.46, 0.62), crevasse * 0.58);

    float rockMix = smoothstep(0.42, 0.86, rockExp);
    if (rockMix > 0.04) {
      MatSample rok = sampleMatSimple(albArr, pbrArr, 3, matUv, matDdx, matDdy);
      col = mix(col, tintPhoto(rok.albedo, vec3(0.28, 0.30, 0.35), 0.72), rockMix * 0.82);
      res.roughness = mix(clamp(0.24 + ice.rough * 0.26, 0.20, 0.55), 0.86, rockMix);
    } else {
      res.roughness = clamp(0.24 + ice.rough * 0.26, 0.20, 0.55);
    }
    res.albedo = col;
    res.microNxy = ice.nxy * 0.85;
    res.ao = ice.ao;
    return res;
  }

  // Ocean evaluation helper (computed only when pixel is near/below sea level)
  vec3 oceanCol = vec3(0.0);
  float oceanRough = 0.14;
  vec2 oceanNxy = vec2(0.0);
  if (hasWater && elev < 24.0) {
    float t1 = smoothstep(-5800.0, -2400.0, elev);
    float t2 = smoothstep(-2400.0, -480.0, elev);
    float t3 = smoothstep(-480.0, -90.0, elev);
    float t4 = smoothstep(-90.0, -4.0, elev);
    oceanCol = mix(vec3(0.024, 0.075, 0.165), vec3(0.045, 0.145, 0.285), t1);
    oceanCol = mix(oceanCol, vec3(0.075, 0.235, 0.420), t2);
    oceanCol = mix(oceanCol, vec3(0.140, 0.400, 0.515), t3);
    oceanCol = mix(oceanCol, vec3(0.290, 0.575, 0.625), t4 * 0.85);

    // Subtle river sediment plumes fanning out from major coastal river mouths
    float plume = riverOrPlume * smoothstep(0.0, -1800.0, elev);
    if (plume > 0.02) {
      vec3 sedCol = mix(vec3(0.22, 0.44, 0.46), vec3(0.46, 0.47, 0.36), clamp(plume * 1.1, 0.0, 1.0));
      oceanCol = mix(oceanCol, sedCol, clamp(plume * 0.68, 0.0, 0.72));
    }

    // Sea ice / coastal Antarctic-style ice shelves (only sampled when active!)
    if (iceMask > 0.02) {
      MatSample ice = sampleMatAdaptive(albArr, pbrArr, 5, matUv, matDdx, matDdy, hexWeight * 0.65);
      float crev = smoothstep(0.48, 0.18, ice.height);
      vec3 iceCol = tintPhoto(ice.albedo, vec3(0.84, 0.90, 0.94), 0.55);
      iceCol = mix(iceCol, vec3(0.32, 0.50, 0.64), crev * 0.38 * (1.0 - iceMask * 0.5));
      float si = clamp(iceMask * 0.96, 0.0, 1.0);
      oceanCol = mix(oceanCol, iceCol, si);
      oceanRough = mix(0.14, 0.40, si);
      oceanNxy = ice.nxy * 0.42 * si;
    }

    if (elev < -18.0) {
      res.albedo = oceanCol;
      res.microNxy = oceanNxy;
      res.roughness = oceanRough;
      res.ao = 1.0;
      res.isWater = 1.0 - clamp(iceMask, 0.0, 1.0);
      return res;
    }
  }

  // Land surface: continuous biome palette + true Top-2 material weight selection
  // Slots: 0=forest, 1=plain/soil, 2=dune, 3=alpine rock, 4=basalt, 5=ice, 6=regolith, 7=coast sediment
  bool isMars = (planetClass == 5);
  bool isArid = (planetClass == 6);

  // Subtle organic moisture breakup so desert/steppe/forest boundaries feather naturally
  float mWarp = sin(matUv.x * 0.45 + cos(matUv.y * 0.38)) * 0.035;
  float m = clamp(moist + mWarp, 0.0, 1.0);

  float altRock = smoothstep(1750.0, 3450.0, elev);
  float rockW = clamp(max(altRock * 0.82, smoothstep(0.30, 0.78, rockExp)), 0.0, 1.0);
  float coastW = hasWater ? (1.0 - smoothstep(0.0, 110.0, elev)) : 0.0;

  // 100% continuous biome tint (richer Blue Marble contrast, zero hard thresholds)
  vec3 sandWarm = isMars ? vec3(0.58, 0.33, 0.21) : vec3(0.68, 0.54, 0.35);
  vec3 sandCool = isMars ? vec3(0.46, 0.30, 0.21) : vec3(0.50, 0.44, 0.34);
  vec3 sandCol = mix(sandCool, sandWarm, smoothstep(6.0, 24.0, temp));

  vec3 meadow = vec3(0.28, 0.39, 0.19);
  vec3 savanna = vec3(0.48, 0.43, 0.23);
  vec3 plainCol = mix(meadow, savanna, smoothstep(16.0, 27.0, temp));
  if (isMars) {
    plainCol = mix(plainCol, vec3(0.44, 0.31, 0.21), 0.54);
  } else if (isArid) {
    plainCol = mix(sandCol, plainCol, 0.45);
  }

  vec3 boreal = vec3(0.11, 0.22, 0.15);
  vec3 tempFor = vec3(0.10, 0.25, 0.14);
  vec3 tropFor = vec3(0.06, 0.20, 0.10);
  vec3 forestCol = mix(mix(boreal, tempFor, smoothstep(4.0, 14.0, temp)), tropFor, smoothstep(18.0, 26.0, temp));

  vec3 tundraCol = vec3(0.35, 0.36, 0.30);
  float tundraT = 1.0 - smoothstep(-2.0, 6.5, temp);

  vec3 shoreCol = mix(vec3(0.58, 0.50, 0.36), vec3(0.38, 0.41, 0.29), smoothstep(0.24, 0.56, m));
  vec3 rockCol = isMars
    ? vec3(0.38, 0.23, 0.17)
    : mix(vec3(0.24, 0.22, 0.20), vec3(0.38, 0.35, 0.32), smoothstep(1600.0, 3800.0, elev));

  vec3 biomeCol = mix(sandCol, plainCol, smoothstep(0.14, 0.48, m));
  float forestBlend = smoothstep(0.42, 0.80, m) * smoothstep(0.0, 7.0, temp);
  biomeCol = mix(biomeCol, forestCol, forestBlend);
  biomeCol = mix(biomeCol, tundraCol, tundraT * 0.82 * (1.0 - rockW * 0.5));
  if (hasWater && !isArid) {
    biomeCol = mix(biomeCol, shoreCol, coastW * 0.52 * (1.0 - rockW));
  }
  biomeCol = mix(biomeCol, rockCol, rockW * 0.88);

  // Smooth material weights -> pick Top-2 (strictly 2 atlas evaluations per pixel)
  float wSand = (1.0 - smoothstep(0.14, 0.48, m)) * (1.0 - rockW * 0.85) + (isArid ? 0.55 : 0.0);
  float wForest = smoothstep(0.40, 0.78, m) * smoothstep(0.0, 7.0, temp) * (1.0 - rockW * 0.90);
  float wPlain = max(0.0, (1.0 - min(1.0, wSand + wForest)) * (1.0 - rockW * 0.85));
  float wRock = rockW;
  float wCoast = (hasWater && !isArid) ? coastW * 0.72 * (1.0 - rockW) : 0.0;
  int rockSlot = isMars ? 4 : 3;

  int matA = 1;
  float w1 = wPlain;
  int matB = 2;
  float w2 = -1.0;

  if (wSand > w1) { matB = matA; w2 = w1; matA = 2; w1 = wSand; }
  else if (wSand > w2) { matB = 2; w2 = wSand; }

  if (wForest > w1) { matB = matA; w2 = w1; matA = 0; w1 = wForest; }
  else if (wForest > w2) { matB = 0; w2 = wForest; }

  if (wRock > w1) { matB = matA; w2 = w1; matA = rockSlot; w1 = wRock; }
  else if (wRock > w2) { matB = rockSlot; w2 = wRock; }

  if (wCoast > w1) { matB = matA; w2 = w1; matA = 7; w1 = wCoast; }
  else if (wCoast > w2) { matB = 7; w2 = wCoast; }

  float t12 = clamp(max(w2, 0.0) / max(w1 + max(w2, 0.0), 1e-4), 0.0, 1.0);

  MatSample sA = sampleMatAdaptive(albArr, pbrArr, matA, matUv, matDdx, matDdy, hexWeight);
  MatSample sB = sampleMatAdaptive(albArr, pbrArr, matB, matUv, matDdx, matDdy, hexWeight);
  MatSample mBlend = blendTop2(sA, sB, t12);

  vec3 landCol = tintPhoto(mBlend.albedo, biomeCol, 0.72);
  float landRough = clamp(mix(0.68, 0.94, mBlend.rough), 0.62, 0.96);
  vec2 landNxy = mBlend.nxy * mix(0.65, 1.10, rockW);

  // Rivers on land
  if (hasWater && riverOrPlume > 0.56 && iceMask < 0.65) {
    float rt = smoothstep(0.56, 0.86, riverOrPlume);
    landCol = mix(landCol, vec3(0.13, 0.36, 0.56), 0.48 + rt * 0.44);
    landRough = mix(landRough, 0.18, 0.6 + rt * 0.35);
  }

  // Active hotspot volcanic basalt & incandescent caldera fissures
  if (volc > 0.52) {
    MatSample bas = sampleMatSimple(albArr, pbrArr, 4, matUv, matDdx, matDdy);
    float vt = smoothstep(0.52, 0.90, volc);
    float crack = smoothstep(0.42, 0.10, bas.height);
    vec3 basCol = tintPhoto(bas.albedo, vec3(0.17, 0.15, 0.14), 0.72);
    landCol = mix(landCol, basCol, vt * (1.0 - iceMask * 0.45) * 0.78);
    landNxy = mix(landNxy, bas.nxy * 1.1, vt * 0.75);
    float glow = smoothstep(0.68, 0.98, volc) * (0.18 + crack * 0.9);
    res.emissive = blackbodyLava(glow) * glow * 1.25;
  }

  // Polar ice sheets & alpine snowline (only sampled when active!)
  if (iceMask > 0.02) {
    MatSample ice = sampleMatAdaptive(albArr, pbrArr, 5, matUv, matDdx, matDdy, hexWeight * 0.65);
    float snowW = clamp(iceMask * (1.0 - rockW * 0.22), 0.0, 1.0);
    vec3 snowCol = tintPhoto(ice.albedo, vec3(0.88, 0.91, 0.94), 0.52);
    landCol = mix(landCol, snowCol, snowW);
    landRough = mix(landRough, clamp(0.32 + ice.rough * 0.30, 0.28, 0.65), snowW);
    landNxy = mix(landNxy, ice.nxy * 0.55, snowW);
  }

  // Smooth coastline blend
  if (hasWater && elev < 24.0) {
    float cb = smoothstep(-18.0, 24.0, elev);
    res.albedo = mix(oceanCol, landCol, cb);
    res.microNxy = mix(oceanNxy, landNxy, cb);
    res.roughness = mix(oceanRough, landRough, cb);
    res.ao = mix(1.0, mBlend.ao, cb);
    res.isWater = (1.0 - cb) * (1.0 - clamp(iceMask, 0.0, 1.0));
  } else {
    res.albedo = landCol;
    res.microNxy = landNxy;
    res.roughness = landRough;
    res.ao = mBlend.ao * (1.0 - erosionOrShelf * 0.20);
  }
  return res;
}

vec3 applyOrbitalPost(
  vec3 litColor,
  vec3 emissive,
  vec3 atmosColor,
  float atmosDensity,
  float viewHaze,
  float postEnabled
) {
  vec3 col = litColor + emissive;
  if (postEnabled > 0.5) {
    // Subtle atmospheric aerial perspective scaled by planet pressure (zero on Barren)
    float haze = clamp(viewHaze * atmosDensity * 0.16, 0.0, 0.24);
    col = mix(col, atmosColor * 0.90 + col * 0.22, haze);
    // Light Sentinel-2 / Blue Marble color grading: cool shadows, subtly warm highlights
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 cool = vec3(0.95, 0.99, 1.05);
    vec3 warm = vec3(1.03, 1.01, 0.97);
    col *= mix(cool, warm, smoothstep(0.15, 0.78, lum));
    // Preserve clear biome color separation
    col = mix(vec3(lum), col, 1.02);
    col = acesFilmic(col * 0.96);
  } else {
    col = clamp(col, 0.0, 1.0);
  }
  return col;
}
`;
