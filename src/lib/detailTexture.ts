/**
 * Generates a seamless, tileable 512x512 procedural terrain micro-detail RGBA texture
 * in memory (zero network requests, instant startup):
 *   R = multi-octave craggy rock/relief height detail
 *   G = organic foliage/soil mottling grain
 *   B = directional wind-ripple / sedimentary strata detail
 *   A = micro-crevice / ridge contrast mask
 */

function hashPeriodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const n00 = hashPeriodic(x0, y0, period, seed);
  const n10 = hashPeriodic(x0 + 1, y0, period, seed);
  const n01 = hashPeriodic(x0, y0 + 1, period, seed);
  const n11 = hashPeriodic(x0 + 1, y0 + 1, period, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(u, v, period, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / Math.max(norm, 1e-5);
}

function periodicRidged(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    const n = periodicNoise(u, v, period, seed + i * 131) * 2 - 1;
    const r = 1 - Math.abs(n);
    sum += amp * r * r;
    norm += amp;
    amp *= 0.52;
    period *= 2;
  }
  return sum / Math.max(norm, 1e-5);
}

let cachedDetail: { data: Uint8Array; size: number } | null = null;

export function getTerrainDetailTexture(size = 512): { data: Uint8Array; size: number } {
  if (cachedDetail && cachedDetail.size === size) return cachedDetail;

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // R: multi-octave craggy rock/relief height detail
      const rock = periodicRidged(u, v, 8, 5, 101);
      // G: organic foliage / soil grain
      const soil = periodicFbm(u, v, 12, 5, 317);
      // B: directional wind-ripple / sedimentary strata
      const warp = periodicFbm(u, v, 6, 3, 541) * 0.16;
      const strata = 0.5 + 0.5 * Math.sin(((u * 8 + v * 3) + warp * 8) * Math.PI * 2);
      // A: crisp micro-crevice / ridge contrast mask
      const crevice = periodicRidged(u, v, 16, 4, 787);

      data[idx] = Math.max(0, Math.min(255, Math.round(rock * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(soil * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(strata * 255)));
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(crevice * 255)));
    }
  }

  cachedDetail = { data, size };
  return cachedDetail;
}
