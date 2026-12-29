use std::f32::consts::PI;

/// Deterministic Xoshiro256** PRNG seeded via SplitMix64.
/// Guarantees identical planets across Windows and Linux for the same seed.
#[derive(Clone, Debug)]
pub struct Rng {
    s: [u64; 4],
}

impl Rng {
    pub fn from_seed(mut seed: u64) -> Self {
        let mut next_split = || {
            seed = seed.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = seed;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            z ^ (z >> 31)
        };
        Self {
            s: [next_split(), next_split(), next_split(), next_split()],
        }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        let result = (self.s[1].wrapping_mul(5)).rotate_left(7).wrapping_mul(9);
        let t = self.s[1] << 17;
        self.s[2] ^= self.s[0];
        self.s[3] ^= self.s[1];
        self.s[1] ^= self.s[2];
        self.s[0] ^= self.s[3];
        self.s[2] ^= t;
        self.s[3] = self.s[3].rotate_left(45);
        result
    }

    #[inline]
    pub fn next_f32(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32) / ((1u64 << 24) as f32)
    }

    #[inline]
    pub fn range_f32(&mut self, min: f32, max: f32) -> f32 {
        min + (max - min) * self.next_f32()
    }

    #[inline]
    pub fn range_usize(&mut self, min: usize, max: usize) -> usize {
        if max <= min {
            return min;
        }
        min + (self.next_u64() as usize % (max - min))
    }

    /// Uniform random point on the unit 3D sphere.
    pub fn random_unit_vec3(&mut self) -> [f32; 3] {
        let u = self.range_f32(-1.0, 1.0);
        let theta = self.range_f32(0.0, 2.0 * PI);
        let r = (1.0 - u * u).max(0.0).sqrt();
        [r * theta.cos(), u, r * theta.sin()]
    }
}

#[inline]
pub fn lat_lon_to_vec3(lat_deg: f32, lon_deg: f32) -> [f32; 3] {
    let lat = lat_deg.to_radians();
    let lon = lon_deg.to_radians();
    let cl = lat.cos();
    [cl * lon.cos(), lat.sin(), cl * lon.sin()]
}

/// Precomputes longitude `(cos, sin)` lookup tables once per grid pass
/// so row loops avoid millions of redundant trigonometric evaluations.
pub fn precompute_lon_sincos(width: usize) -> (Vec<f32>, Vec<f32>) {
    let mut cos_v = Vec::with_capacity(width);
    let mut sin_v = Vec::with_capacity(width);
    let wf = width as f32;
    for x in 0..width {
        let lon = (((x as f32 + 0.5) / wf) * 360.0 - 180.0).to_radians();
        cos_v.push(lon.cos());
        sin_v.push(lon.sin());
    }
    (cos_v, sin_v)
}

#[inline]
pub fn dot3(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline]
pub fn cross3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

#[inline]
pub fn normalize3(v: [f32; 3]) -> [f32; 3] {
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len < 1e-8 {
        [0.0, 1.0, 0.0]
    } else {
        [v[0] / len, v[1] / len, v[2] / len]
    }
}

#[inline]
pub fn sub3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
fn hash3(x: i32, y: i32, z: i32, seed: u64) -> f32 {
    let mut h = seed
        ^ (x as i64 as u64).wrapping_mul(0x9e37_79b1_85eb_ca87)
        ^ (y as i64 as u64).wrapping_mul(0xc2b2_ae3d_27d4_eb4f)
        ^ (z as i64 as u64).wrapping_mul(0x1656_67b1_9e37_79f9);
    h = (h ^ (h >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    h = (h ^ (h >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    h ^= h >> 31;
    // Map to [-1.0, 1.0]
    ((h >> 40) as f32) / ((1u64 << 23) as f32) - 1.0
}

#[inline]
fn grad_dot(ix: i32, iy: i32, iz: i32, dx: f32, dy: f32, dz: f32, seed: u64) -> f32 {
    let mut h = seed
        .wrapping_add((ix as i64 as u64).wrapping_mul(0x27d4_eb2f_1656_67c5))
        .wrapping_add((iy as i64 as u64).wrapping_mul(0x9e37_79b1_85eb_ca87))
        .wrapping_add((iz as i64 as u64).wrapping_mul(0xc2b2_ae3d_27d4_eb4f));
    h = (h ^ (h >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    h = (h ^ (h >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    h ^= h >> 31;
    // 12 classic Perlin 3D gradients + 4 repeats
    let g = h & 15;
    let u = if g < 8 { dx } else { dy };
    let v = if g < 4 {
        dy
    } else if g == 12 || g == 14 {
        dx
    } else {
        dz
    };
    let s1 = if (g & 1) == 0 { u } else { -u };
    let s2 = if (g & 2) == 0 { v } else { -v };
    s1 + s2
}

#[inline]
fn fade(t: f32) -> f32 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

#[inline]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Fast 3D Perlin gradient noise returning approximately [-1.0, 1.0].
#[inline]
pub fn noise3(x: f32, y: f32, z: f32, seed: u64) -> f32 {
    let xi = x.floor() as i32;
    let yi = y.floor() as i32;
    let zi = z.floor() as i32;

    let xf = x - xi as f32;
    let yf = y - yi as f32;
    let zf = z - zi as f32;

    let u = fade(xf);
    let v = fade(yf);
    let w = fade(zf);

    let n000 = grad_dot(xi, yi, zi, xf, yf, zf, seed);
    let n100 = grad_dot(xi + 1, yi, zi, xf - 1.0, yf, zf, seed);
    let n010 = grad_dot(xi, yi + 1, zi, xf, yf - 1.0, zf, seed);
    let n110 = grad_dot(xi + 1, yi + 1, zi, xf - 1.0, yf - 1.0, zf, seed);
    let n001 = grad_dot(xi, yi, zi + 1, xf, yf, zf - 1.0, seed);
    let n101 = grad_dot(xi + 1, yi, zi + 1, xf - 1.0, yf, zf - 1.0, seed);
    let n011 = grad_dot(xi, yi + 1, zi + 1, xf, yf - 1.0, zf - 1.0, seed);
    let n111 = grad_dot(xi + 1, yi + 1, zi + 1, xf - 1.0, yf - 1.0, zf - 1.0, seed);

    let nx00 = lerp(n000, n100, u);
    let nx10 = lerp(n010, n110, u);
    let nx01 = lerp(n001, n101, u);
    let nx11 = lerp(n011, n111, u);

    let nxy0 = lerp(nx00, nx10, v);
    let nxy1 = lerp(nx01, nx11, v);

    lerp(nxy0, nxy1, w).clamp(-1.0, 1.0)
}

/// Multi-octave Fractal Brownian Motion on 3D coordinates.
pub fn fbm3(p: [f32; 3], seed: u64, octaves: u32, base_freq: f32, lacunarity: f32, gain: f32) -> f32 {
    let mut sum = 0.0;
    let mut amp = 1.0;
    let mut freq = base_freq;
    let mut norm = 0.0;
    for i in 0..octaves {
        let s = seed.wrapping_add((i as u64).wrapping_mul(0x517c_c1b7_2722_0a95));
        sum += amp * noise3(p[0] * freq, p[1] * freq, p[2] * freq, s);
        norm += amp;
        amp *= gain;
        freq *= lacunarity;
    }
    if norm > 0.0 {
        sum / norm
    } else {
        0.0
    }
}

/// Ridged multifractal noise (0.0..1.0) ideal for organic mountain chains.
pub fn ridged_fbm3(p: [f32; 3], seed: u64, octaves: u32, base_freq: f32) -> f32 {
    let mut sum = 0.0;
    let mut amp = 0.5;
    let mut freq = base_freq;
    let mut weight = 1.0;
    let mut norm = 0.0;
    for i in 0..octaves {
        let s = seed.wrapping_add((i as u64).wrapping_mul(0x94d0_49bb_1331_11eb));
        let n = 1.0 - noise3(p[0] * freq, p[1] * freq, p[2] * freq, s).abs();
        let signal = n * n * weight;
        weight = (signal * 1.9).clamp(0.15, 1.0);
        sum += signal * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.08;
    }
    if norm > 0.0 {
        (sum / norm).clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Domain-warped FBM for realistic, swirled continent coastlines and weather bands.
pub fn domain_warped_fbm3(p: [f32; 3], seed: u64, octaves: u32, base_freq: f32, warp: f32) -> f32 {
    let wx = fbm3(p, seed ^ 0x1234_5678, 3, base_freq * 0.85, 2.0, 0.5) * warp;
    let wy = fbm3(p, seed ^ 0x9abc_def0, 3, base_freq * 0.85, 2.0, 0.5) * warp;
    let wz = fbm3(p, seed ^ 0xfedc_ba98, 3, base_freq * 0.85, 2.0, 0.5) * warp;
    fbm3([p[0] + wx, p[1] + wy, p[2] + wz], seed, octaves, base_freq, 2.05, 0.5)
}

#[allow(dead_code)]
#[inline]
pub fn value_noise_hash(x: i32, y: i32, z: i32, seed: u64) -> f32 {
    hash3(x, y, z, seed)
}

#[inline]
fn hash3_u64(x: i32, y: i32, z: i32, seed: u64) -> u64 {
    let mut h = seed
        ^ (x as i64 as u64).wrapping_mul(0x9e37_79b1_85eb_ca87)
        ^ (y as i64 as u64).wrapping_mul(0xc2b2_ae3d_27d4_eb4f)
        ^ (z as i64 as u64).wrapping_mul(0x1656_67b1_9e37_79f9);
    h = (h ^ (h >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    h = (h ^ (h >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    h ^ (h >> 31)
}

/// Fast 3D Cellular / Worley noise returning `(f1, f2 - f1)`.
/// Great for forest canopy clusters, jagged rock crags, canyon cracks, and sea-ice floes.
pub fn worley3(p: [f32; 3], seed: u64, freq: f32) -> (f32, f32) {
    let sx = p[0] * freq;
    let sy = p[1] * freq;
    let sz = p[2] * freq;
    let ix = sx.floor() as i32;
    let iy = sy.floor() as i32;
    let iz = sz.floor() as i32;
    let fx = sx - ix as f32;
    let fy = sy - iy as f32;
    let fz = sz - iz as f32;

    let mut f1 = 10.0f32;
    let mut f2 = 10.0f32;

    for dz in -1..=1 {
        for dy in -1..=1 {
            for dx in -1..=1 {
                let h = hash3_u64(ix + dx, iy + dy, iz + dz, seed);
                let ox = ((h & 0xffff) as f32) / 65535.0;
                let oy = (((h >> 16) & 0xffff) as f32) / 65535.0;
                let oz = (((h >> 32) & 0xffff) as f32) / 65535.0;

                let rx = dx as f32 + ox - fx;
                let ry = dy as f32 + oy - fy;
                let rz = dz as f32 + oz - fz;
                let d2 = rx * rx + ry * ry + rz * rz;
                if d2 < f1 {
                    f2 = f1;
                    f1 = d2;
                } else if d2 < f2 {
                    f2 = d2;
                }
            }
        }
    }
    let d1 = f1.sqrt();
    let d2 = f2.sqrt();
    (d1.clamp(0.0, 1.5), (d2 - d1).clamp(0.0, 1.5))
}

/// Domain-warped directional wave pattern (0..1) for desert dunes and sedimentary strata.
pub fn dune_striation3(p: [f32; 3], seed: u64, freq: f32) -> f32 {
    let warp = fbm3(p, seed ^ 0x51a7_3301, 2, freq * 0.25, 2.0, 0.5) * 3.8;
    let phase = (p[0] * 0.72 + p[1] * 0.28 + p[2] * 0.64) * freq + warp;
    0.5 + 0.5 * phase.sin()
}
