use rayon::prelude::*;

use super::noise::{dune_striation3, fbm3, lat_lon_to_vec3, precompute_lon_sincos, ridged_fbm3, worley3};
use super::types::*;

#[inline]
fn lerp_f32(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t.clamp(0.0, 1.0)
}

/// Exact Hermite smoothstep supporting BOTH ascending (`edge0 < edge1`)
/// and descending (`edge0 > edge1`) transitions.
#[inline]
pub fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let diff = edge1 - edge0;
    if diff.abs() < 1e-6 {
        return if x >= edge1 { 1.0 } else { 0.0 };
    }
    let t = ((x - edge0) / diff).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn lerp_u8(a: u8, b: u8, t: f32) -> u8 {
    let t = t.clamp(0.0, 1.0);
    (a as f32 + (b as f32 - a as f32) * t).clamp(0.0, 255.0) as u8
}

#[inline]
fn lerp_rgb(a: [u8; 3], b: [u8; 3], t: f32) -> [u8; 3] {
    [
        lerp_u8(a[0], b[0], t),
        lerp_u8(a[1], b[1], t),
        lerp_u8(a[2], b[2], t),
    ]
}

#[inline]
fn lerp_rgb_f(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    let t = t.clamp(0.0, 1.0);
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

fn sample_gradient(stops: &[(f32, [u8; 3])], t: f32) -> [u8; 3] {
    let t = t.clamp(0.0, 1.0);
    for w in stops.windows(2) {
        let (t0, c0) = w[0];
        let (t1, c1) = w[1];
        if t <= t1 {
            let local = ((t - t0) / (t1 - t0).max(1e-5)).clamp(0.0, 1.0);
            return lerp_rgb(c0, c1, local);
        }
    }
    stops.last().map(|s| s.1).unwrap_or([255, 255, 255])
}

/// FLIR Ironbow / Inferno thermal infrared palette (physical radiation map).
pub fn infrared_color(t: f32) -> [u8; 3] {
    const STOPS: &[(f32, [u8; 3])] = &[
        (0.00, [8, 10, 28]),
        (0.18, [34, 18, 92]),
        (0.36, [104, 26, 128]),
        (0.54, [182, 52, 88]),
        (0.70, [232, 108, 40]),
        (0.86, [248, 190, 52]),
        (1.00, [252, 248, 224]),
    ];
    sample_gradient(STOPS, t)
}

/// Classic wall-map / planisfério physical atlas palette.
fn atlas_land_color(elev_m: f32, temp_c: f32) -> [u8; 3] {
    if temp_c < -8.0 || elev_m > 4200.0 {
        return [244, 247, 250];
    }
    const STOPS: &[(f32, [u8; 3])] = &[
        (0.00, [183, 212, 156]), // pale green coastal lowlands
        (0.10, [210, 223, 158]), // warm yellow-green plains
        (0.24, [235, 226, 184]), // cream / buff plateau
        (0.42, [224, 198, 150]), // soft sandstone
        (0.60, [207, 163, 116]), // ochre highlands
        (0.78, [182, 132, 98]),  // terracotta mountains
        (0.92, [158, 147, 138]), // alpine grey-brown
        (1.00, [242, 245, 248]), // snow peaks
    ];
    sample_gradient(STOPS, (elev_m.max(0.0) / 5000.0).clamp(0.0, 1.0))
}

fn atlas_ocean_color(elev_m: f32) -> [u8; 3] {
    const OCEAN: &[(f32, [u8; 3])] = &[
        (0.00, [42, 94, 150]),   // deep atlas blue
        (0.45, [70, 130, 184]),  // mid ocean
        (0.84, [127, 179, 216]), // continental shelf
        (1.00, [184, 221, 240]), // luminous coastal rim
    ];
    sample_gradient(OCEAN, ((elev_m + 5600.0) / 5600.0).clamp(0.0, 1.0))
}

/// Hypsometric elevation ramp from deep ocean trench to snow peaks.
fn hypsometric_color(elev_m: f32, has_water: bool) -> [u8; 3] {
    if elev_m < 0.0 && has_water {
        const OCEAN: &[(f32, [u8; 3])] = &[
            (0.00, [8, 22, 52]),
            (0.35, [16, 52, 102]),
            (0.72, [34, 102, 152]),
            (0.95, [76, 158, 188]),
            (1.00, [132, 196, 210]),
        ];
        let t = ((elev_m + 6800.0) / 6800.0).clamp(0.0, 1.0);
        sample_gradient(OCEAN, t)
    } else {
        const LAND: &[(f32, [u8; 3])] = &[
            (0.00, [62, 118, 72]),
            (0.14, [112, 152, 88]),
            (0.32, [188, 178, 112]),
            (0.54, [158, 118, 80]),
            (0.76, [120, 98, 86]),
            (0.92, [196, 200, 206]),
            (1.00, [242, 245, 248]),
        ];
        let t = (elev_m.max(0.0) / 5800.0).clamp(0.0, 1.0);
        sample_gradient(LAND, t)
    }
}

fn parse_hex_rgb(hex: &str) -> [u8; 3] {
    let h = hex.trim_start_matches('#');
    if h.len() == 6 {
        let r = u8::from_str_radix(&h[0..2], 16).unwrap_or(128);
        let g = u8::from_str_radix(&h[2..4], 16).unwrap_or(128);
        let b = u8::from_str_radix(&h[4..6], 16).unwrap_or(128);
        [r, g, b]
    } else {
        [128, 128, 128]
    }
}

#[inline]
fn sample_bilinear(field: &[f32], w: usize, h: usize, u: f32, v: f32) -> f32 {
    let fx = (u.rem_euclid(1.0)) * (w as f32) - 0.5;
    let fy = (v.clamp(0.0, 1.0)) * (h as f32) - 0.5;
    let x0 = fx.floor() as isize;
    let y0 = fy.floor() as isize;
    let tx = fx - x0 as f32;
    let ty = fy - y0 as f32;

    let ix0 = x0.rem_euclid(w as isize) as usize;
    let ix1 = (x0 + 1).rem_euclid(w as isize) as usize;
    let iy0 = y0.clamp(0, (h - 1) as isize) as usize;
    let iy1 = (y0 + 1).clamp(0, (h - 1) as isize) as usize;

    let v00 = field[iy0 * w + ix0];
    let v10 = field[iy0 * w + ix1];
    let v01 = field[iy1 * w + ix0];
    let v11 = field[iy1 * w + ix1];

    lerp_f32(lerp_f32(v00, v10, tx), lerp_f32(v01, v11, tx), ty)
}

/// Sculpted Swiss-style multi-directional hillshade + slope magnitude + micro-valley AO.
#[inline]
fn swiss_shade(dx_m: f32, dy_m: f32, span_m: f32, strength: f32, erosion: f32) -> (f32, f32, [f32; 3]) {
    let gx = (dx_m / span_m) * strength;
    let gy = (dy_m / span_m) * strength;
    let slope = (gx * gx + gy * gy).sqrt();
    let nx = -gx;
    let ny = -gy;
    let nz = 1.0f32;
    let inv = 1.0 / (nx * nx + ny * ny + nz * nz).sqrt();
    let n = [nx * inv, ny * inv, nz * inv];

    // Primary crisp NW sun
    let sun = (n[0] * -0.58 + n[1] * -0.46 + n[2] * 0.67).max(0.0);
    // Soft cool SE ambient sky fill
    let fill = (n[0] * 0.45 + n[1] * 0.42 + n[2] * 0.78).max(0.0);
    // Valley ambient occlusion from carved hydraulic erosion channels
    let ao = 1.0 - (erosion * 0.24).clamp(0.0, 0.26);

    let shade = ((0.44 + sun * 0.62 + fill * 0.20) * ao).clamp(0.36, 1.28);
    let tint = [
        shade * (1.0 + sun * 0.055 - (1.0 - sun) * 0.025),
        shade,
        shade * (1.0 - sun * 0.028 + (1.0 - sun) * 0.055),
    ];
    (shade, slope, tint)
}

/// Photorealistic Blue-Marble-style continuous surface color with Worley, ridged strata,
/// wind-swept dunes, valley erosion carving, and correctly oriented polar/alpine snow.
#[allow(clippy::too_many_arguments)]
fn realistic_surface_rgb(
    planet_class: PlanetClass,
    elev: f32,
    temp: f32,
    moist: f32,
    cont: f32,
    near_land: f32,
    slope: f32,
    river: f32,
    erosion: f32,
    volc: f32,
    p: [f32; 3],
    seed: u64,
    extra_detail: bool,
) -> ([u8; 3], f32) {
    let has_water = planet_class.has_liquid_water();

    // Multi-scale procedural material signals on the 3D unit sphere
    let g1 = fbm3(p, seed ^ 0x9911_aa22, 3, 22.0, 2.15, 0.5);
    let g2 = if extra_detail {
        fbm3(p, seed ^ 0x77cc_33dd, 2, 62.0, 2.2, 0.5)
    } else {
        0.0
    };
    let grain = g1 * 0.72 + g2 * 0.36;
    let rock_strata = ridged_fbm3(p, seed ^ 0x4488_2266, 3, if extra_detail { 36.0 } else { 18.0 });
    let (w_f1, w_edge) = worley3(p, seed ^ 0x3141_5926, if extra_detail { 42.0 } else { 22.0 });
    let dune = dune_striation3(p, seed ^ 0x2718_2818, if extra_detail { 38.0 } else { 19.0 });

    // Micro-bump factor returned to modulate directional relief shading per biome
    let mut micro_bump: f32;

    // Exotic / uninhabited planets
    match planet_class {
        PlanetClass::Barren => {
            let dust = lerp_rgb_f([108.0, 102.0, 96.0], [156.0, 148.0, 138.0], (elev + 1500.0) / 5500.0);
            let basalt = [68.0, 64.0, 62.0];
            let mix_r = smoothstep(0.18, 0.85, slope * 0.8 + rock_strata * 0.4);
            let crag = (1.0 - w_f1.min(1.0)) * 0.16;
            let mut c = lerp_rgb_f(dust, basalt, mix_r);
            let k = 1.0 + grain * 0.15 + (crag - 0.08);
            c = [c[0] * k, c[1] * k, c[2] * k];
            micro_bump = (rock_strata - 0.5) * 0.28 + grain * 0.12;
            return (
                [c[0].clamp(0.0, 255.0) as u8, c[1].clamp(0.0, 255.0) as u8, c[2].clamp(0.0, 255.0) as u8],
                micro_bump,
            );
        }
        PlanetClass::Volcanic => {
            // Cooled dark basalt & ash plains, localized magma basins with floating crust plates,
            // and narrow incandescent tectonic fissures.
            let ash_tone = lerp_rgb_f(
                [28.0, 26.0, 26.0],
                [64.0, 52.0, 46.0],
                (rock_strata * 0.65 + (elev.max(0.0) / 4200.0).clamp(0.0, 1.0) * 0.35).clamp(0.0, 1.0),
            );
            let basin = smoothstep(140.0, -240.0, elev) * smoothstep(0.62, 0.90, volc);
            let crust_plates = smoothstep(0.05, 0.22, w_edge);
            let basin_lava = basin * (1.0 - crust_plates * 0.72);
            let fissure = smoothstep(0.07, 0.0, w_edge) * smoothstep(0.52, 0.86, volc);
            let lava_t = (basin_lava + fissure * 0.85).clamp(0.0, 1.0);

            // Darken cooled plates floating inside magma basins for sharp geological contrast
            let cooled = lerp_rgb_f(ash_tone, [16.0, 15.0, 15.0], basin * crust_plates * 0.75);
            let heat = (basin_lava * (0.55 + (1.0 - crust_plates) * 0.35) + fissure * (0.68 + volc * 0.28) + grain * 0.08).clamp(0.0, 1.0);
            let lava = if heat < 0.45 {
                lerp_rgb_f([24.0, 12.0, 10.0], [124.0, 22.0, 8.0], heat / 0.45)
            } else if heat < 0.78 {
                lerp_rgb_f([124.0, 22.0, 8.0], [218.0, 66.0, 14.0], (heat - 0.45) / 0.33)
            } else {
                lerp_rgb_f([218.0, 66.0, 14.0], [252.0, 184.0, 60.0], (heat - 0.78) / 0.22)
            };
            let c = lerp_rgb_f(cooled, lava, lava_t);
            micro_bump = (rock_strata - 0.5) * 0.28 * (1.0 - lava_t * 0.85);
            return (
                [c[0].clamp(0.0, 255.0) as u8, c[1].clamp(0.0, 255.0) as u8, c[2].clamp(0.0, 255.0) as u8],
                micro_bump,
            );
        }
        PlanetClass::Toxic => {
            if elev < 0.0 {
                let depth = smoothstep(-3200.0, 0.0, elev);
                let c = lerp_rgb_f([94.0, 104.0, 32.0], [164.0, 168.0, 54.0], depth);
                let k = 1.0 + grain * 0.1;
                return (
                    [(c[0] * k).clamp(0.0, 255.0) as u8, (c[1] * k).clamp(0.0, 255.0) as u8, (c[2] * k).clamp(0.0, 255.0) as u8],
                    0.0,
                );
            }
            let base = lerp_rgb_f([104.0, 94.0, 58.0], [150.0, 134.0, 76.0], rock_strata * 0.65);
            let c = lerp_rgb_f(base, [76.0, 70.0, 58.0], smoothstep(2100.0, 4000.0, elev));
            let k = 1.0 + grain * 0.16 + (dune - 0.5) * 0.08;
            return (
                [(c[0] * k).clamp(0.0, 255.0) as u8, (c[1] * k).clamp(0.0, 255.0) as u8, (c[2] * k).clamp(0.0, 255.0) as u8],
                (rock_strata - 0.5) * 0.22,
            );
        }
        PlanetClass::Frozen => {
            let ice_base = lerp_rgb_f([154.0, 184.0, 206.0], [220.0, 232.0, 242.0], smoothstep(-38.0, -4.0, temp + grain * 6.0));
            let crack = smoothstep(0.12, 0.0, w_edge);
            let glacier = lerp_rgb_f(ice_base, [104.0, 138.0, 164.0], (crack * 0.65 + (rock_strata - 0.5).max(0.0) * 0.45).clamp(0.0, 1.0));
            // Steep cliffs expose dark rock (descending smoothstep: 1 on steep, 0 on flat)
            let rock_exposure = smoothstep(0.32, 0.92, slope);
            let c = lerp_rgb_f(glacier, [82.0, 88.0, 98.0], rock_exposure * 0.85);
            let k = 1.0 + grain * 0.08;
            return (
                [(c[0] * k).clamp(0.0, 255.0) as u8, (c[1] * k).clamp(0.0, 255.0) as u8, (c[2] * k).clamp(0.0, 255.0) as u8],
                (rock_strata - 0.5) * 0.18 + crack * -0.1,
            );
        }
        _ => {}
    }

    // Ocean color (NASA Blue Marble style bathymetry + shelf turquoise + seafloor ridges + proper polar sea ice)
    let compute_ocean = || -> ([f32; 3], f32) {
        let abyss = [7.0, 24.0, 50.0];
        let deep = [14.0, 44.0, 86.0];
        let mid = [22.0, 70.0, 122.0];
        let shelf = [42.0, 122.0, 152.0];
        let coastal = [88.0, 174.0, 186.0];

        let t1 = smoothstep(-5800.0, -2400.0, elev);
        let t2 = smoothstep(-2400.0, -480.0, elev);
        let t3 = smoothstep(-480.0, -85.0, elev);
        let t4 = smoothstep(-85.0, -4.0, elev);

        let mut water = lerp_rgb_f(abyss, deep, t1);
        water = lerp_rgb_f(water, mid, t2);
        water = lerp_rgb_f(water, shelf, t3);
        water = lerp_rgb_f(water, coastal, t4 * 0.85);

        // Subtle oceanic ridge/basin texture visible through bathymetry
        let sea_tex = 1.0 + grain * 0.045 + (rock_strata - 0.5) * 0.04 * (1.0 - t3);
        water = [water[0] * sea_tex, water[1] * sea_tex, water[2] * sea_tex];

        // Polar sea ice & Antarctic-style coastal shelves (open ocean resists freezing)
        let sea_ice_t = super::climate::sea_ice_factor(temp, cont, near_land, grain);
        if sea_ice_t > 0.01 {
            let floe_fracture = smoothstep(0.10, 0.0, w_edge);
            let ice = lerp_rgb_f([196.0, 214.0, 226.0], [228.0, 236.0, 242.0], (0.5 + grain * 0.35).clamp(0.0, 1.0));
            let cracked_ice = lerp_rgb_f(ice, [64.0, 102.0, 134.0], floe_fracture * (1.0 - sea_ice_t) * 0.72);
            water = lerp_rgb_f(water, cracked_ice, sea_ice_t * 0.96);
        }
        (water, sea_ice_t * (rock_strata - 0.5) * 0.08)
    };

    if has_water && elev < -16.0 {
        let (c, mb) = compute_ocean();
        return (
            [c[0].clamp(0.0, 255.0) as u8, c[1].clamp(0.0, 255.0) as u8, c[2].clamp(0.0, 255.0) as u8],
            mb,
        );
    }

    // Continuous land surface (temperature x moisture x slope x erosion)
    let m = (moist + grain * 0.09).clamp(0.0, 1.0);
    let t = temp + grain * 2.0;

    // Deserts & Badlands with wind-swept dunes and terracotta strata
    let sand = [206.0, 176.0, 132.0];
    let ochre = [180.0, 128.0, 82.0];
    let hamada = [132.0, 114.0, 92.0];
    let desert_warm = lerp_rgb_f(
        lerp_rgb_f(sand, ochre, dune * 0.65),
        hamada,
        smoothstep(0.58, 0.90, rock_strata) * 0.55,
    );
    let desert_cool = lerp_rgb_f([162.0, 148.0, 120.0], [134.0, 122.0, 102.0], dune * 0.45);
    let dry_mask = 1.0 - smoothstep(0.18, 0.44, m);
    let dry_col = lerp_rgb_f(desert_cool, desert_warm, smoothstep(8.0, 24.0, t));

    // Savanna / Steppe / Temperate Plains
    let savanna = lerp_rgb_f([148.0, 140.0, 82.0], [170.0, 152.0, 96.0], (0.5 + grain * 0.5).clamp(0.0, 1.0));
    let meadow = lerp_rgb_f([88.0, 118.0, 62.0], [116.0, 138.0, 74.0], (0.5 + g1 * 0.5).clamp(0.0, 1.0));
    let mid_col = lerp_rgb_f(meadow, savanna, smoothstep(16.0, 26.0, t));

    // Forests with rich canopy clustering via Worley noise
    let canopy_var = (1.0 - w_f1.min(1.0)) * 0.5 + 0.5;
    let boreal = lerp_rgb_f([38.0, 64.0, 48.0], [54.0, 82.0, 62.0], canopy_var);
    let temp_for = lerp_rgb_f([36.0, 74.0, 44.0], [58.0, 98.0, 56.0], canopy_var);
    let trop_for = lerp_rgb_f([24.0, 62.0, 34.0], [42.0, 88.0, 46.0], canopy_var);
    let wet_col = lerp_rgb_f(
        lerp_rgb_f(boreal, temp_for, smoothstep(4.0, 14.0, t)),
        trop_for,
        smoothstep(18.0, 26.0, t),
    );
    let wet_mask = smoothstep(0.44, 0.78, m);

    let mut land = if m < 0.44 {
        lerp_rgb_f(dry_col, mid_col, smoothstep(0.18, 0.44, m))
    } else {
        lerp_rgb_f(mid_col, wet_col, wet_mask)
    };

    // Tundra transition in cold climates (DESCENDING smoothstep: 1 when t <= -2°C, 0 when t >= 6°C)
    let tundra_t = smoothstep(6.0, -2.0, t);
    let tundra_col = lerp_rgb_f([118.0, 120.0, 102.0], [148.0, 138.0, 120.0], (0.5 + grain * 0.45).clamp(0.0, 1.0));
    land = lerp_rgb_f(land, tundra_col, tundra_t * 0.85);

    // Coastal beach / wetland transition
    if has_water && elev < 85.0 {
        let beach_t = 1.0 - smoothstep(0.0, 85.0, elev);
        let shore = if m < 0.42 { [192.0, 174.0, 136.0] } else { [134.0, 142.0, 104.0] };
        land = lerp_rgb_f(land, shore, beach_t * 0.52);
    }

    // MarsTerraformed rust/terracotta tone in arid interiors
    if planet_class == PlanetClass::MarsTerraformed {
        let rust_t = (1.0 - smoothstep(0.28, 0.65, m)) * 0.55;
        land = lerp_rgb_f(land, [166.0, 102.0, 70.0], rust_t);
    }

    // Exposed striated granite/slate bedrock on high altitudes, steep slopes & eroded canyon walls
    let alt_rock = smoothstep(1750.0, 3350.0, elev + grain * 280.0);
    let slope_rock = smoothstep(0.26, 0.85, slope);
    let canyon_rock = erosion * smoothstep(0.18, 0.72, slope) * 0.65;
    let rock_mix = (alt_rock * 0.75 + slope_rock * 0.88 + canyon_rock).clamp(0.0, 1.0);
    let strata_tone = (rock_strata * 0.65 + dune * 0.35).clamp(0.0, 1.0);
    let bedrock = lerp_rgb_f([76.0, 72.0, 68.0], [126.0, 118.0, 108.0], strata_tone);
    land = lerp_rgb_f(land, bedrock, rock_mix);

    // Polar caps & irregular alpine snowline (DESCENDING smoothstep on temperature!)
    let snow_by_temp = smoothstep(-2.5, -10.5, temp + grain * 2.2);
    let snow_by_alt = smoothstep(3350.0, 4650.0, elev + grain * 360.0 - slope * 520.0);
    // Snow gathers slightly in valleys, sheds off sheer vertical cliffs
    let snow_t = (snow_by_temp.max(snow_by_alt * (1.0 - slope_rock * 0.32))).clamp(0.0, 1.0);
    let snow_col = lerp_rgb_f([210.0, 220.0, 230.0], [238.0, 242.0, 246.0], (0.5 + grain * 0.3).clamp(0.0, 1.0));
    land = lerp_rgb_f(land, snow_col, snow_t);

    // Subtle dark volcanic basalt/ash tint on active hotspot peaks & calderas
    if volc > 0.58 && elev > 0.0 && snow_t < 0.5 {
        let vt = smoothstep(0.58, 0.92, volc);
        land = lerp_rgb_f(land, [62.0, 56.0, 54.0], vt * 0.55);
    }

    // Alluvial greening in eroded valleys + riparian corridors + anti-aliased rivers
    if has_water && snow_t < 0.65 {
        let valley_green = erosion * (1.0 - slope_rock * 0.7) * smoothstep(0.0, 22.0, temp) * 0.28;
        land = lerp_rgb_f(land, [68.0, 104.0, 56.0], valley_green);

        if river > 0.30 {
            let bank_t = smoothstep(0.30, 0.52, river) * (1.0 - m * 0.55);
            land = lerp_rgb_f(land, [50.0, 88.0, 44.0], bank_t * 0.34);
            if river > 0.50 {
                let rt = smoothstep(0.52, 0.66, river);
                land = lerp_rgb_f(land, [22.0, 62.0, 92.0], rt * 0.84);
            }
        }
    }

    // Material-specific tactile micro-texture + micro-bump relief
    let forest_bump = wet_mask * (1.0 - w_f1.min(1.0) - 0.35) * 0.26;
    let desert_bump = dry_mask * (dune - 0.5) * 0.22;
    let rock_bump = rock_mix * (rock_strata - 0.5) * 0.34;
    micro_bump = (grain * 0.14 + forest_bump + desert_bump + rock_bump) * (1.0 - snow_t * 0.65);

    let tex_amp = lerp_f32(0.14, 0.04, snow_t);
    let tex_k = 1.0 + grain * tex_amp + desert_bump * 0.28 + rock_bump * 0.26;
    land = [land[0] * tex_k, land[1] * tex_k, land[2] * tex_k];

    // Smooth anti-aliased coastline transition (-16m..+14m)
    if has_water && elev < 14.0 {
        let (ocean, omb) = compute_ocean();
        let blend = smoothstep(-16.0, 14.0, elev);
        land = lerp_rgb_f(ocean, land, blend);
        micro_bump = lerp_f32(omb, micro_bump, blend);
    }

    (
        [
            land[0].clamp(0.0, 255.0) as u8,
            land[1].clamp(0.0, 255.0) as u8,
            land[2].clamp(0.0, 255.0) as u8,
        ],
        micro_bump,
    )
}

#[inline]
fn base_territory_color(
    grid: &PlanetGrid,
    x: usize,
    y: usize,
    terr_colors: &[[u8; 3]],
) -> ([u8; 3], f32) {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let tid = grid.territory_id[y * w + x] as usize;
    if tid == 0 || tid >= terr_colors.len() {
        return ([120, 125, 132], 0.0);
    }
    let xm = (x + w - 1) % w;
    let xp = (x + 1) % w;
    let ym = y.saturating_sub(1);
    let yp = (y + 1).min(h - 1);

    let mut diff_count = 0.0f32;
    let mut is_coast = false;
    for &(nx, ny) in &[(xm, y), (xp, y), (x, ym), (x, yp)] {
        let ntid = grid.territory_id[ny * w + nx] as usize;
        if ntid != 0 && ntid != tid {
            diff_count += 1.0;
        }
        if grid.elevation_m[ny * w + nx] < 0.0 {
            is_coast = true;
        }
    }
    let border_alpha = if diff_count > 0.0 {
        (diff_count * 0.58).clamp(0.0, 0.94)
    } else if is_coast && grid.stats.planet_class.has_liquid_water() {
        0.58
    } else {
        0.0
    };
    (terr_colors[tid], border_alpha)
}

#[inline]
fn micro_elevation(grid: &PlanetGrid, u: f32, v: f32, p: [f32; 3], zoom: f32) -> f32 {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let base = sample_bilinear(&grid.elevation_m, w, h, u, v);
    if zoom <= 1.2 {
        return base;
    }
    let amp = (zoom - 1.0).clamp(0.0, 6.0) / 6.0;
    let detail_seed = grid.config.seed ^ 0x55aa_11ee_99cc_2277;
    let n1 = fbm3(p, detail_seed, 3, 20.0, 2.1, 0.5);
    let n2 = if zoom > 3.0 {
        ridged_fbm3(p, detail_seed ^ 0x3377, 2, 52.0) - 0.5
    } else {
        0.0
    };
    let plain_damp = smoothstep(250.0, 2100.0, base).max(0.16);
    let coast_damp = smoothstep(0.0, 900.0, base.abs()) * 0.72 + 0.28;
    base + (n1 + n2 * 0.45) * (155.0 * (0.45 + amp * 0.55) * coast_damp * plain_damp)
}

fn sample_territory_smooth(
    grid: &PlanetGrid,
    u: f32,
    v: f32,
    p: [f32; 3],
    zoom: f32,
    terr_colors: &[[u8; 3]],
) -> ([u8; 3], f32) {
    let w = grid.width as usize;
    let h = grid.height as usize;

    let warp_scale = (0.00095 / (zoom * 0.25).max(1.0)).min(0.00095);
    let ws = grid.config.seed ^ 0x7e22_b07d_ea01_4200;
    let du = fbm3(p, ws, 2, 26.0, 2.0, 0.5) * warp_scale;
    let dv = fbm3(p, ws ^ 0x9999, 2, 26.0, 2.0, 0.5) * warp_scale * 2.0;

    let su = (u + du).rem_euclid(1.0);
    let sv = (v + dv).clamp(0.0, 1.0);

    let fx = su * (w as f32) - 0.5;
    let fy = sv * (h as f32) - 0.5;
    let x0 = fx.floor() as isize;
    let y0 = fy.floor() as isize;
    let tx = fx - x0 as f32;
    let ty = fy - y0 as f32;

    let mut weights: [(u16, f32); 4] = [(0, 0.0); 4];
    let mut count = 0usize;

    let corners = [
        (x0, y0, (1.0 - tx) * (1.0 - ty)),
        (x0 + 1, y0, tx * (1.0 - ty)),
        (x0, y0 + 1, (1.0 - tx) * ty),
        (x0 + 1, y0 + 1, tx * ty),
    ];

    let mut total_land_w = 0.0f32;
    for &(cx, cy, cw) in &corners {
        let ix = cx.rem_euclid(w as isize) as usize;
        let iy = cy.clamp(0, (h - 1) as isize) as usize;
        let tid = grid.territory_id[iy * w + ix];
        if tid == 0 {
            continue;
        }
        total_land_w += cw;
        let mut found = false;
        for entry in weights.iter_mut().take(count) {
            if entry.0 == tid {
                entry.1 += cw;
                found = true;
                break;
            }
        }
        if !found && count < 4 {
            weights[count] = (tid, cw);
            count += 1;
        }
    }

    if count == 0 || total_land_w < 1e-4 {
        return ([118, 124, 130], 0.0);
    }

    let mut best_id = 0u16;
    let mut best_w = -1.0f32;
    let mut second_w = 0.0f32;
    for &(id, wt) in weights.iter().take(count) {
        if wt > best_w {
            second_w = best_w.max(0.0);
            best_w = wt;
            best_id = id;
        } else if wt > second_w {
            second_w = wt;
        }
    }

    let dominance = best_w / total_land_w;
    let color = if (best_id as usize) < terr_colors.len() {
        terr_colors[best_id as usize]
    } else {
        [128, 128, 128]
    };

    // Crisp constant-screen-width dark border at ALL zoom levels (no fading/thinning)
    let edge_hi = (0.50 + 0.40 / (zoom * 0.42).max(1.0)).clamp(0.56, 0.88);
    let border_strength = if count >= 2 && second_w > 0.04 {
        smoothstep(edge_hi, 0.50, dominance)
    } else {
        0.0
    };
    (color, border_strength)
}

#[inline]
fn shade_ir_color(
    temp: f32,
    volc: f32,
    f_min: f32,
    f_max: f32,
    shade: f32,
    is_coast: bool,
) -> [u8; 3] {
    let k = (temp + 273.15).max(1.0);
    let flux_norm = ((k.powf(1.6) - f_min) / (f_max - f_min).max(1.0)).clamp(0.0, 1.0);
    let ir_t = (flux_norm + volc * 0.14).clamp(0.0, 1.0);
    let mut col = infrared_color(ir_t);
    let s = 0.88 + 0.14 * shade;
    col = [
        (col[0] as f32 * s).clamp(0.0, 255.0) as u8,
        (col[1] as f32 * s).clamp(0.0, 255.0) as u8,
        (col[2] as f32 * s).clamp(0.0, 255.0) as u8,
    ];
    if is_coast {
        col = lerp_rgb(col, [240, 244, 248], 0.34);
    }
    col
}

/// Shared Water & Hydrology color calculation used identically by global and zoomed tiles
/// so ice/snow never shifts or disappears when zooming in.
#[allow(clippy::too_many_arguments)]
fn water_layer_rgb(
    elev: f32,
    temp: f32,
    moist: f32,
    cont: f32,
    near_land: f32,
    slope: f32,
    river: f32,
    shade: f32,
    has_water: bool,
) -> [u8; 3] {
    if elev < 0.0 && has_water {
        let t = ((elev + 6200.0) / 6200.0).clamp(0.0, 1.0);
        const WATER_DEPTH: &[(f32, [u8; 3])] = &[
            (0.00, [8, 22, 48]),
            (0.45, [18, 64, 118]),
            (0.82, [38, 122, 168]),
            (1.00, [94, 186, 206]),
        ];
        let mut col = sample_gradient(WATER_DEPTH, t);
        let si = super::climate::sea_ice_factor(temp, cont, near_land, 0.0);
        if si > 0.01 {
            col = lerp_rgb(col, [206, 224, 238], si * 0.88);
        }
        col
    } else {
        const MOIST_RAMP: &[(f32, [u8; 3])] = &[
            (0.00, [156, 104, 62]),
            (0.26, [194, 166, 106]),
            (0.50, [98, 158, 118]),
            (0.74, [36, 126, 174]),
            (1.00, [22, 68, 152]),
        ];
        let mut col = sample_gradient(MOIST_RAMP, moist);
        let s = 0.85 + 0.16 * shade;
        col = [
            (col[0] as f32 * s).clamp(0.0, 255.0) as u8,
            (col[1] as f32 * s).clamp(0.0, 255.0) as u8,
            (col[2] as f32 * s).clamp(0.0, 255.0) as u8,
        ];
        if river > 0.30 && has_water {
            let bank_t = smoothstep(0.30, 0.52, river);
            col = lerp_rgb(col, [42, 112, 154], bank_t * 0.28);
            if river > 0.50 {
                let rt = smoothstep(0.52, 0.66, river);
                col = lerp_rgb(col, [118, 206, 238], rt * 0.88);
            }
        }
        // Continuous snow/ice mask matching render_phys_b_rgba across all zoom levels
        let snow_t = smoothstep(-2.5, -10.5, temp)
            .max(smoothstep(3350.0, 4650.0, elev - slope * 520.0));
        if snow_t > 0.01 {
            col = lerp_rgb(col, [218, 230, 240], snow_t * 0.94);
        }
        col
    }
}

/// High-resolution vector SDF river rasterizer for zoomed regional tiles (handles ±180° wrap).
fn rasterize_river_tile(grid: &PlanetGrid, req: &TileRequest, tw: usize, th: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; tw * th];
    if grid.river_segments.is_empty() {
        return out;
    }
    let lon_span = (req.lon_max - req.lon_min).max(0.5);
    let lat_span = (req.lat_max - req.lat_min).max(0.5);
    let u_min = (req.lon_min + 180.0) / 360.0;
    let u_span = lon_span / 360.0;
    let v_min = (90.0 - req.lat_max) / 180.0;
    let v_span = lat_span / 180.0;
    let twf = tw as f32;
    let thf = th as f32;
    let gw = grid.width as f32;
    let zoom = req.zoom.clamp(1.0, 20.0);

    // Gentle sub-linear zoom scaling so rivers stay crisp and slender at high zoom
    let zoom_scale = 1.0 + (zoom - 1.0).max(0.0).ln_1p() * 0.45;
    let pad_u = (0.008 / zoom.sqrt()).max(0.002);
    let pad_v = pad_u * 2.0;

    for seg in &grid.river_segments {
        let sv_min = seg.v0.min(seg.v1);
        let sv_max = seg.v0.max(seg.v1);
        if sv_max < v_min - pad_v || sv_min > v_min + v_span + pad_v {
            continue;
        }
        let half_w = (seg.half_width_u * gw * zoom_scale).clamp(0.36, 1.65);
        let eff_hw = half_w * seg.intensity - (1.0 - seg.intensity) * 0.28;
        let rip_outer = half_w + 1.55;
        let rip_inner = half_w + 0.30;

        let mid_v = ((seg.v0 + seg.v1) * 0.5).clamp(0.0, 1.0);
        let lon_scale = (90.0 - mid_v * 180.0).to_radians().cos().abs().max(0.22);

        for shift in [-1.0f32, 0.0, 1.0] {
            let su0 = seg.u0 + shift;
            let su1 = seg.u1 + shift;
            let su_min = su0.min(su1);
            let su_max = su0.max(su1);
            if su_max < u_min - pad_u || su_min > u_min + u_span + pad_u {
                continue;
            }
            let x0 = ((su0 - u_min) / u_span) * twf;
            let x1 = ((su1 - u_min) / u_span) * twf;
            let y0 = ((seg.v0 - v_min) / v_span) * thf;
            let y1 = ((seg.v1 - v_min) / v_span) * thf;

            let aspect = (u_span / twf) / (v_span / thf).max(1e-6);
            let sx = (x1 - x0) * aspect * lon_scale;
            let sy = y1 - y0;
            let seg_len2 = sx * sx + sy * sy;

            let pad_x = (rip_outer + 0.4) / (aspect * lon_scale).max(0.2);
            let xi_min = (x0.min(x1) - pad_x).floor().max(0.0) as usize;
            let xi_max = (x0.max(x1) + pad_x).ceil().min(twf - 1.0) as usize;
            let yi_min = (y0.min(y1) - rip_outer - 0.4).floor().max(0.0) as usize;
            let yi_max = (y0.max(y1) + rip_outer + 0.4).ceil().min(thf - 1.0) as usize;
            let organic_bank = zoom > 1.8 && half_w > 0.55;

            for yi in yi_min..=yi_max {
                let py = yi as f32 + 0.5;
                let row_off = yi * tw;
                for xi in xi_min..=xi_max {
                    let px = xi as f32 + 0.5;
                    let rx = (px - x0) * aspect * lon_scale;
                    let ry = py - y0;
                    let t = if seg_len2 > 1e-6 {
                        ((rx * sx + ry * sy) / seg_len2).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    let dx = rx - sx * t;
                    let dy = ry - sy * t;
                    let dist = (dx * dx + dy * dy).sqrt();
                    let eff_dist = if organic_bank {
                        let jitter = ((px * 0.45 + py * 0.31).sin()
                            * (px * 0.27 - py * 0.53).cos())
                            * 0.14
                            * half_w;
                        (dist + jitter).max(0.0)
                    } else {
                        dist
                    };
                    if eff_dist > rip_outer {
                        continue;
                    }
                    let sdf = (0.56 + (eff_hw - eff_dist) * 0.34).clamp(0.0, 1.0);
                    let rip = smoothstep(rip_outer, rip_inner, eff_dist)
                        * (0.30 + 0.14 * seg.intensity);
                    let val = sdf.max(rip);
                    if val > out[row_off + xi] {
                        out[row_off + xi] = val;
                    }
                }
            }
        }
    }
    out
}

pub fn render_layer_rgba(grid: &PlanetGrid, layer: MapLayer) -> Vec<u8> {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let has_water = grid.stats.planet_class.has_liquid_water();
    let planet_class = grid.stats.planet_class;

    let max_tid = grid.stats.territories.iter().map(|t| t.id).max().unwrap_or(0) as usize;
    let mut terr_colors = vec![[128u8, 128, 128]; max_tid + 1];
    for t in &grid.stats.territories {
        if (t.id as usize) < terr_colors.len() {
            terr_colors[t.id as usize] = parse_hex_rgb(&t.color);
        }
    }

    let k_min = (grid.stats.min_temp_c + 273.15).max(1.0);
    let k_max = (grid.stats.max_temp_c.max(grid.stats.min_temp_c + 1.0) + 273.15).max(k_min + 1.0);
    let f_min = k_min.powf(1.6);
    let f_max = k_max.powf(1.6);
    let seed = grid.config.seed;
    let (lon_cos, lon_sin) = precompute_lon_sincos(w);

    let rows: Vec<Vec<u8>> = (0..h)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (h as f32);
            let lat_rad = (90.0 - v * 180.0).to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();
            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            let mut row = Vec::with_capacity(w * 4);

            for x in 0..w {
                let p = [lat_cos * lon_cos[x], lat_sin, lat_cos * lon_sin[x]];
                let idx = y * w + x;
                let xm = (x + w - 1) % w;
                let xp = (x + 1) % w;

                let elev = grid.elevation_m[idx];
                let temp = grid.temperature_c[idx];
                let moist = grid.moisture[idx];
                let cont = grid.continentality[idx];
                let near_land = grid.coastal_shelf[idx];
                let bio = grid.biome_id[idx];
                let river = grid.river_flow[idx];
                let er = grid.erosion[idx];
                let volc = grid.volcanism[idx];
                let stress = grid.tectonic_stress[idx];

                let dx_m = grid.elevation_m[y * w + xp] - grid.elevation_m[y * w + xm];
                let dy_m = grid.elevation_m[yp * w + x] - grid.elevation_m[ym * w + x];
                let (shade, slope, tint) = swiss_shade(dx_m, dy_m, 1480.0, 1.68, er);

                let rgb: [u8; 3] = match layer {
                    MapLayer::Satellite => {
                        let (base, micro_bump) = realistic_surface_rgb(
                            planet_class,
                            elev,
                            temp,
                            moist,
                            cont,
                            near_land,
                            slope,
                            river,
                            er,
                            volc,
                            p,
                            seed,
                            false,
                        );
                        let is_open_water = elev < -8.0
                            && has_water
                            && super::climate::sea_ice_factor(temp, cont, near_land, 0.0) < 0.35;
                        let bm = 1.0 + micro_bump * 0.42;
                        let sh = if is_open_water {
                            let s = (0.86 + 0.14 * shade) * bm;
                            [s, s, s]
                        } else {
                            [tint[0] * bm, tint[1] * bm, tint[2] * bm]
                        };
                        [
                            (base[0] as f32 * sh[0]).clamp(0.0, 255.0) as u8,
                            (base[1] as f32 * sh[1]).clamp(0.0, 255.0) as u8,
                            (base[2] as f32 * sh[2]).clamp(0.0, 255.0) as u8,
                        ]
                    }

                    MapLayer::Elevation => {
                        let base = hypsometric_color(elev, has_water);
                        let mut col = [
                            (base[0] as f32 * tint[0]).clamp(0.0, 255.0) as u8,
                            (base[1] as f32 * tint[1]).clamp(0.0, 255.0) as u8,
                            (base[2] as f32 * tint[2]).clamp(0.0, 255.0) as u8,
                        ];
                        if elev > 0.0 {
                            let rem = elev % 800.0;
                            if rem < 28.0 {
                                col = lerp_rgb(col, [24, 28, 34], 0.34);
                            }
                        } else if elev > -55.0 && has_water {
                            col = lerp_rgb(col, [22, 32, 46], 0.42);
                        }
                        col
                    }

                    MapLayer::Infrared => {
                        let is_coast = elev > 0.0
                            && has_water
                            && (grid.elevation_m[y * w + xp] <= 0.0
                                || grid.elevation_m[yp * w + x] <= 0.0);
                        shade_ir_color(temp, volc, f_min, f_max, shade, is_coast)
                    }

                    MapLayer::Water => {
                        water_layer_rgb(elev, temp, moist, cont, near_land, slope, river, shade, has_water)
                    }

                    MapLayer::Biomes => {
                        let base = biome_color_rgb(bio);
                        [
                            (base[0] as f32 * tint[0]).clamp(0.0, 255.0) as u8,
                            (base[1] as f32 * tint[1]).clamp(0.0, 255.0) as u8,
                            (base[2] as f32 * tint[2]).clamp(0.0, 255.0) as u8,
                        ]
                    }

                    MapLayer::Tectonics => {
                        let pid = grid.plate_id[idx] as usize;
                        let mut col = grid.plates.get(pid).map(|pl| pl.color).unwrap_or([90, 94, 102]);
                        if elev < 0.0 && has_water {
                            col = lerp_rgb(col, [18, 22, 30], 0.42);
                        }
                        let is_plate_edge = grid.plate_id[y * w + xp] != pid as u16
                            || grid.plate_id[yp * w + x] != pid as u16;
                        if is_plate_edge {
                            col = [232, 236, 240];
                        } else if stress > 0.14 {
                            let t = ((stress - 0.14) / 0.72).clamp(0.0, 1.0);
                            col = lerp_rgb(col, [216, 78, 88], t * 0.90);
                        } else if stress < -0.14 {
                            let t = ((-stress - 0.14) / 0.72).clamp(0.0, 1.0);
                            col = lerp_rgb(col, [62, 178, 204], t * 0.90);
                        }
                        if volc > 0.52 {
                            let vt = ((volc - 0.52) / 0.48).clamp(0.0, 1.0);
                            col = lerp_rgb(col, [232, 186, 62], vt * 0.85);
                        }
                        col
                    }

                    MapLayer::Territories => {
                        if elev < 0.0 && has_water {
                            let depth_t = ((elev + 5200.0) / 5200.0).clamp(0.0, 1.0);
                            lerp_rgb([16, 26, 42], [32, 54, 78], depth_t)
                        } else {
                            let (tc, border_a) = base_territory_color(grid, x, y, &terr_colors);
                            let mut col = if grid.territory_id[idx] > 0 {
                                lerp_rgb([92, 96, 102], tc, 0.70)
                            } else {
                                biome_color_rgb(bio)
                            };
                            col = [
                                (col[0] as f32 * tint[0]).clamp(0.0, 255.0) as u8,
                                (col[1] as f32 * tint[1]).clamp(0.0, 255.0) as u8,
                                (col[2] as f32 * tint[2]).clamp(0.0, 255.0) as u8,
                            ];
                            if border_a > 0.02 {
                                col = lerp_rgb(col, [12, 16, 22], border_a);
                            } else if elev > 0.0 && river > 0.50 && has_water {
                                let rt = smoothstep(0.52, 0.66, river);
                                col = lerp_rgb(col, [40, 110, 164], rt * 0.72);
                            }
                            col
                        }
                    }

                    MapLayer::Atlas => {
                        if elev < 0.0 && has_water {
                            let mut col = atlas_ocean_color(elev);
                            let si = super::climate::sea_ice_factor(temp, cont, near_land, 0.0);
                            if si > 0.02 {
                                col = lerp_rgb(col, [232, 240, 246], si * 0.80);
                            }
                            col
                        } else {
                            let base = atlas_land_color(elev, temp);
                            let soft_shade = 0.84 + 0.20 * shade;
                            let mut col = [
                                (base[0] as f32 * soft_shade).clamp(0.0, 255.0) as u8,
                                (base[1] as f32 * soft_shade).clamp(0.0, 255.0) as u8,
                                (base[2] as f32 * soft_shade).clamp(0.0, 255.0) as u8,
                            ];
                            // Subtle natural contour dividers for plateaus and cordilleras
                            if (elev > 980.0 && elev < 1030.0) || (elev > 2470.0 && elev < 2530.0) {
                                col = lerp_rgb(col, [96, 78, 62], 0.24);
                            }
                            if elev > 0.0 && river > 0.50 && has_water {
                                let rt = smoothstep(0.52, 0.66, river);
                                col = lerp_rgb(col, [42, 108, 168], rt * 0.90);
                            }
                            let is_coast = has_water
                                && (grid.elevation_m[y * w + xp] < 0.0
                                    || grid.elevation_m[y * w + xm] < 0.0
                                    || grid.elevation_m[yp * w + x] < 0.0
                                    || grid.elevation_m[ym * w + x] < 0.0);
                            if is_coast {
                                col = lerp_rgb(col, [38, 66, 94], 0.80);
                            }
                            col
                        }
                    }
                };

                row.push(rgb[0]);
                row.push(rgb[1]);
                row.push(rgb[2]);
                row.push(255);
            }
            row
        })
        .collect();

    let mut out = Vec::with_capacity(w * h * 4);
    for r in rows {
        out.extend(r);
    }
    out
}

pub fn render_region_tile_rgba(grid: &PlanetGrid, req: &TileRequest) -> Vec<u8> {
    let tw = req.tile_width.clamp(128, 1280) as usize;
    let th = req.tile_height.clamp(128, 960) as usize;
    let gw = grid.width as usize;
    let gh = grid.height as usize;
    let has_water = grid.stats.planet_class.has_liquid_water();
    let planet_class = grid.stats.planet_class;
    let seed = grid.config.seed;
    let zoom = req.zoom.clamp(1.0, 20.0);

    let max_tid = grid.stats.territories.iter().map(|t| t.id).max().unwrap_or(0) as usize;
    let mut terr_colors = vec![[128u8, 128, 128]; max_tid + 1];
    for t in &grid.stats.territories {
        if (t.id as usize) < terr_colors.len() {
            terr_colors[t.id as usize] = parse_hex_rgb(&t.color);
        }
    }

    let k_min = (grid.stats.min_temp_c + 273.15).max(1.0);
    let k_max = (grid.stats.max_temp_c.max(grid.stats.min_temp_c + 1.0) + 273.15).max(k_min + 1.0);
    let f_min = k_min.powf(1.6);
    let f_max = k_max.powf(1.6);

    let lon_span = (req.lon_max - req.lon_min).max(0.5);
    let lat_span = (req.lat_max - req.lat_min).max(0.5);
    let du = (lon_span / 360.0) / (tw as f32);
    let dv = (lat_span / 180.0) / (th as f32);
    let span_m = (1480.0 / (zoom * 0.45).max(1.0)).max(240.0);
    let tile_river = if matches!(
        req.layer,
        MapLayer::Satellite | MapLayer::Water | MapLayer::Territories | MapLayer::Atlas
    ) && !grid.river_segments.is_empty()
    {
        Some(rasterize_river_tile(grid, req, tw, th))
    } else {
        None
    };

    let rows: Vec<Vec<u8>> = (0..th)
        .into_par_iter()
        .map(|y| {
            let fy = (y as f32 + 0.5) / (th as f32);
            let lat = (req.lat_max - fy * lat_span).clamp(-89.98, 89.98);
            let v = ((90.0 - lat) / 180.0).clamp(0.0, 1.0);
            let mut row = Vec::with_capacity(tw * 4);

            for x in 0..tw {
                let fx = (x as f32 + 0.5) / (tw as f32);
                let lon = req.lon_min + fx * lon_span;
                let u = ((lon + 180.0) / 360.0).rem_euclid(1.0);
                let p = lat_lon_to_vec3(lat, lon);

                let elev = micro_elevation(grid, u, v, p, zoom);
                let elev_xp = micro_elevation(grid, u + du, v, lat_lon_to_vec3(lat, lon + du * 360.0), zoom);
                let elev_xm = micro_elevation(grid, u - du, v, lat_lon_to_vec3(lat, lon - du * 360.0), zoom);
                let elev_yp = micro_elevation(grid, u, (v + dv).clamp(0.0, 1.0), lat_lon_to_vec3((lat - dv * 180.0).clamp(-89.98, 89.98), lon), zoom);
                let elev_ym = micro_elevation(grid, u, (v - dv).clamp(0.0, 1.0), lat_lon_to_vec3((lat + dv * 180.0).clamp(-89.98, 89.98), lon), zoom);

                let er = sample_bilinear(&grid.erosion, gw, gh, u, v);
                let (shade, slope, tint) = swiss_shade(elev_xp - elev_xm, elev_yp - elev_ym, span_m, 1.55, er);

                let temp = sample_bilinear(&grid.temperature_c, gw, gh, u, v);
                let moist = sample_bilinear(&grid.moisture, gw, gh, u, v);
                let cont = sample_bilinear(&grid.continentality, gw, gh, u, v);
                let near_land = sample_bilinear(&grid.coastal_shelf, gw, gh, u, v);
                let river = if let Some(ref tr) = tile_river {
                    if elev > 0.0 {
                        tr[y * tw + x]
                            .max(sample_bilinear(&grid.river_flow, gw, gh, u, v).min(0.42))
                    } else {
                        0.0
                    }
                } else {
                    sample_bilinear(&grid.river_flow, gw, gh, u, v)
                };
                let volc = sample_bilinear(&grid.volcanism, gw, gh, u, v);
                let stress = sample_bilinear(&grid.tectonic_stress, gw, gh, u, v);

                let rgb: [u8; 3] = match req.layer {
                    MapLayer::Satellite => {
                        let (base, micro_bump) = realistic_surface_rgb(
                            planet_class,
                            elev,
                            temp,
                            moist,
                            cont,
                            near_land,
                            slope,
                            river,
                            er,
                            volc,
                            p,
                            seed,
                            true,
                        );
                        let bm = 1.0 + micro_bump * 0.5;
                        let sh = if elev < -10.0
                            && has_water
                            && super::climate::sea_ice_factor(temp, cont, near_land, 0.0) < 0.35
                        {
                            let s = (0.86 + 0.14 * shade) * bm;
                            [s, s, s]
                        } else {
                            [tint[0] * bm, tint[1] * bm, tint[2] * bm]
                        };
                        [
                            (base[0] as f32 * sh[0]).clamp(0.0, 255.0) as u8,
                            (base[1] as f32 * sh[1]).clamp(0.0, 255.0) as u8,
                            (base[2] as f32 * sh[2]).clamp(0.0, 255.0) as u8,
                        ]
                    }
                    MapLayer::Elevation => {
                        let base = hypsometric_color(elev, has_water);
                        let mut col = [
                            (base[0] as f32 * tint[0]).clamp(0.0, 255.0) as u8,
                            (base[1] as f32 * tint[1]).clamp(0.0, 255.0) as u8,
                            (base[2] as f32 * tint[2]).clamp(0.0, 255.0) as u8,
                        ];
                        let contour_step = if zoom >= 4.0 { 400.0 } else { 800.0 };
                        if elev > 0.0 {
                            let rem = elev % contour_step;
                            if rem < contour_step * 0.035 {
                                col = lerp_rgb(col, [24, 28, 34], 0.34);
                            }
                        } else if elev > -40.0 && has_water {
                            col = lerp_rgb(col, [22, 32, 46], 0.45);
                        }
                        col
                    }
                    MapLayer::Infrared => {
                        let is_coast = has_water && elev > -12.0 && elev < 24.0;
                        shade_ir_color(temp, volc, f_min, f_max, shade, is_coast)
                    }
                    MapLayer::Water => {
                        if has_water && elev >= -12.0 && elev < 14.0 {
                            let sea_col = water_layer_rgb(
                                -20.0, temp, moist, cont, near_land, slope, 0.0, shade, has_water,
                            );
                            let land_col = water_layer_rgb(
                                elev.max(0.1),
                                temp,
                                moist,
                                cont,
                                near_land,
                                slope,
                                river,
                                shade,
                                has_water,
                            );
                            lerp_rgb(sea_col, land_col, smoothstep(-12.0, 14.0, elev))
                        } else {
                            water_layer_rgb(
                                elev, temp, moist, cont, near_land, slope, river, shade, has_water,
                            )
                        }
                    }
                    MapLayer::Biomes => {
                        let ix = ((u * gw as f32).floor() as usize).min(gw - 1);
                        let iy = ((v * gh as f32).floor() as usize).min(gh - 1);
                        let base = biome_color_rgb(grid.biome_id[iy * gw + ix]);
                        [
                            (base[0] as f32 * tint[0]).clamp(0.0, 255.0) as u8,
                            (base[1] as f32 * tint[1]).clamp(0.0, 255.0) as u8,
                            (base[2] as f32 * tint[2]).clamp(0.0, 255.0) as u8,
                        ]
                    }
                    MapLayer::Tectonics => {
                        let ix = ((u * gw as f32).floor() as usize).min(gw - 1);
                        let iy = ((v * gh as f32).floor() as usize).min(gh - 1);
                        let pid = grid.plate_id[iy * gw + ix] as usize;
                        let mut col = grid.plates.get(pid).map(|pl| pl.color).unwrap_or([90, 94, 102]);
                        if elev < 0.0 && has_water {
                            col = lerp_rgb(col, [18, 22, 30], 0.42);
                        }
                        if stress > 0.14 {
                            let t = ((stress - 0.14) / 0.72).clamp(0.0, 1.0);
                            col = lerp_rgb(col, [216, 78, 88], t * 0.90);
                        } else if stress < -0.14 {
                            let t = ((-stress - 0.14) / 0.72).clamp(0.0, 1.0);
                            col = lerp_rgb(col, [62, 178, 204], t * 0.90);
                        }
                        if volc > 0.52 {
                            let vt = ((volc - 0.52) / 0.48).clamp(0.0, 1.0);
                            col = lerp_rgb(col, [232, 186, 62], vt * 0.85);
                        }
                        col
                    }
                    MapLayer::Territories => {
                        if has_water && elev < -14.0 {
                            let depth_t = ((elev + 5200.0) / 5200.0).clamp(0.0, 1.0);
                            if req.life_mode {
                                lerp_rgb([14, 24, 38], [28, 48, 72], depth_t)
                            } else {
                                lerp_rgb([16, 26, 42], [36, 62, 88], depth_t)
                            }
                        } else if req.life_mode {
                            let (_tc, border_a) = sample_territory_smooth(grid, u, v, p, zoom, &terr_colors);
                            let dens = sample_bilinear(&grid.population_density, gw, gh, u, v);
                            let mut col = life_frequency_color(dens);
                            let sh = 0.80 + 0.22 * shade;
                            col = [
                                (col[0] as f32 * sh).clamp(0.0, 255.0) as u8,
                                (col[1] as f32 * sh).clamp(0.0, 255.0) as u8,
                                (col[2] as f32 * sh).clamp(0.0, 255.0) as u8,
                            ];
                            if has_water && elev < 18.0 {
                                let ocean = lerp_rgb([14, 24, 38], [28, 48, 72], 0.95);
                                let coast_blend = smoothstep(-14.0, 18.0, elev);
                                col = lerp_rgb(ocean, col, coast_blend);
                            }
                            if border_a > 0.04 {
                                col = lerp_rgb(col, [232, 238, 245], border_a * 0.65);
                            } else if elev > 0.0 && river > 0.50 && has_water {
                                let rt = smoothstep(0.52, 0.66, river);
                                col = lerp_rgb(col, [70, 134, 178], rt * 0.45);
                            }
                            col
                        } else {
                            let (tc, border_a) = sample_territory_smooth(grid, u, v, p, zoom, &terr_colors);
                            let mut col = lerp_rgb([92, 96, 102], tc, 0.70);
                            col = [
                                (col[0] as f32 * tint[0]).clamp(0.0, 255.0) as u8,
                                (col[1] as f32 * tint[1]).clamp(0.0, 255.0) as u8,
                                (col[2] as f32 * tint[2]).clamp(0.0, 255.0) as u8,
                            ];
                            if has_water && elev < 18.0 {
                                let ocean = lerp_rgb([16, 26, 42], [36, 62, 88], 0.95);
                                let coast_blend = smoothstep(-14.0, 18.0, elev);
                                col = lerp_rgb(ocean, col, coast_blend);
                            }
                            if border_a > 0.02 {
                                col = lerp_rgb(col, [12, 16, 22], border_a * 0.96);
                            } else if elev > 0.0 && river > 0.50 && has_water {
                                let rt = smoothstep(0.52, 0.66, river);
                                col = lerp_rgb(col, [40, 110, 164], rt * 0.72);
                            }
                            col
                        }
                    }
                    MapLayer::Atlas => {
                        if has_water && elev < -12.0 {
                            let mut col = atlas_ocean_color(elev);
                            let si = super::climate::sea_ice_factor(temp, cont, near_land, 0.0);
                            if si > 0.02 {
                                col = lerp_rgb(col, [232, 240, 246], si * 0.80);
                            }
                            col
                        } else {
                            let base = atlas_land_color(elev, temp);
                            let soft_shade = 0.84 + 0.20 * shade;
                            let mut col = [
                                (base[0] as f32 * soft_shade).clamp(0.0, 255.0) as u8,
                                (base[1] as f32 * soft_shade).clamp(0.0, 255.0) as u8,
                                (base[2] as f32 * soft_shade).clamp(0.0, 255.0) as u8,
                            ];
                            // Subtle natural elevation contours for plateaus & cordilleras
                            if (elev > 980.0 && elev < 1030.0) || (elev > 2470.0 && elev < 2530.0) {
                                col = lerp_rgb(col, [96, 78, 62], 0.24);
                            }
                            if has_water && elev < 16.0 {
                                let ocean = atlas_ocean_color(-20.0);
                                let cb = smoothstep(-12.0, 16.0, elev);
                                col = lerp_rgb(ocean, col, cb);
                            } else if elev > 0.0 && river > 0.50 && has_water {
                                let rt = smoothstep(0.52, 0.66, river);
                                col = lerp_rgb(col, [42, 108, 168], rt * 0.90);
                            }
                            let is_coast = has_water
                                && elev >= 0.0
                                && (elev_xp < 0.0 || elev_xm < 0.0 || elev_yp < 0.0 || elev_ym < 0.0);
                            if is_coast {
                                col = lerp_rgb(col, [38, 66, 94], 0.80);
                            }
                            col
                        }
                    }
                };

                row.push(rgb[0]);
                row.push(rgb[1]);
                row.push(rgb[2]);
                row.push(255);
            }
            row
        })
        .collect();

    let mut out = Vec::with_capacity(tw * th * 4);
    for r in rows {
        out.extend(r);
    }
    out
}

/// Cartographic life-frequency ("Frequência da Vida") palette without night lights.
pub fn life_frequency_color(t: f32) -> [u8; 3] {
    const STOPS: &[(f32, [u8; 3])] = &[
        (0.00, [37, 44, 52]),   // #252c34 uninhabited
        (0.15, [44, 94, 99]),   // #2c5e63 sparse
        (0.38, [94, 166, 102]), // #5ea666 low-moderate
        (0.62, [224, 190, 83]), // #e0be53 moderate-high
        (0.82, [230, 120, 53]), // #e67835 high concentration
        (1.00, [220, 50, 88]),  // #dc3258 urban pole / peak activity
    ];
    sample_gradient(STOPS, t)
}

/// Renders the "Frequência da Vida" population-density layer with subtle borders and rivers.
pub fn render_life_frequency_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let has_water = grid.stats.planet_class.has_liquid_water();

    let rows: Vec<Vec<u8>> = (0..h)
        .into_par_iter()
        .map(|y| {
            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            let mut row = Vec::with_capacity(w * 4);
            for x in 0..w {
                let idx = y * w + x;
                let xm = (x + w - 1) % w;
                let xp = (x + 1) % w;
                let elev = grid.elevation_m[idx];

                let rgb = if elev < 0.0 && has_water {
                    let depth_t = ((elev + 5200.0) / 5200.0).clamp(0.0, 1.0);
                    lerp_rgb([14, 24, 38], [28, 48, 72], depth_t)
                } else {
                    let dx_m = grid.elevation_m[y * w + xp] - grid.elevation_m[y * w + xm];
                    let dy_m = grid.elevation_m[yp * w + x] - grid.elevation_m[ym * w + x];
                    let (shade, _slope, tint) = swiss_shade(dx_m, dy_m, 1480.0, 1.35, grid.erosion[idx]);
                    let dens = grid.population_density.get(idx).copied().unwrap_or(0.0);
                    let mut col = life_frequency_color(dens);
                    let sh = 0.78 + 0.24 * shade;
                    col = [
                        (col[0] as f32 * sh * 0.6 + col[0] as f32 * tint[0] * 0.4).clamp(0.0, 255.0) as u8,
                        (col[1] as f32 * sh * 0.6 + col[1] as f32 * tint[1] * 0.4).clamp(0.0, 255.0) as u8,
                        (col[2] as f32 * sh * 0.6 + col[2] as f32 * tint[2] * 0.4).clamp(0.0, 255.0) as u8,
                    ];

                    let river = grid.river_flow[idx];
                    if has_water && river > 0.50 {
                        let rt = smoothstep(0.52, 0.66, river);
                        col = lerp_rgb(col, [70, 134, 178], rt * 0.45);
                    }

                    let tid = grid.territory_id[idx];
                    if tid != 0 {
                        let is_t_edge = (grid.territory_id[y * w + xm] != 0 && grid.territory_id[y * w + xm] != tid)
                            || (grid.territory_id[y * w + xp] != 0 && grid.territory_id[y * w + xp] != tid)
                            || (grid.territory_id[ym * w + x] != 0 && grid.territory_id[ym * w + x] != tid)
                            || (grid.territory_id[yp * w + x] != 0 && grid.territory_id[yp * w + x] != tid);
                        if is_t_edge {
                            col = lerp_rgb(col, [232, 238, 245], 0.56);
                        }
                    }
                    col
                };

                row.push(rgb[0]);
                row.push(rgb[1]);
                row.push(rgb[2]);
                row.push(255);
            }
            row
        })
        .collect();

    let mut out = Vec::with_capacity(w * h * 4);
    for r in rows {
        out.extend(r);
    }
    out
}

/// Renders warm nocturnal city lights strictly derived from populated territories and cities
/// (used exclusively on the 3D globe's night side when enabled).
pub fn render_city_lights_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let total = w * h;
    if grid.stats.territories.is_empty() || grid.stats.estimated_population == 0 {
        let mut out = vec![0u8; total * 4];
        for px in out.chunks_exact_mut(4) {
            px[3] = 255;
        }
        return out;
    }

    let seed = grid.config.seed;
    let (lon_cos, lon_sin) = precompute_lon_sincos(w);
    let mut intensity = vec![0.0f32; total];

    let rows: Vec<Vec<f32>> = (0..h)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / h as f32;
            let lat_rad = (90.0 - v * 180.0).to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();
            let mut row = vec![0.0f32; w];
            for x in 0..w {
                let idx = y * w + x;
                if grid.territory_id[idx] == 0 || grid.elevation_m[idx] <= 0.0 {
                    continue;
                }
                let dens = grid.population_density.get(idx).copied().unwrap_or(0.0);
                if dens < 0.40 {
                    continue;
                }
                let p = [lat_cos * lon_cos[x], lat_sin, lat_cos * lon_sin[x]];

                // Subtle NASA Black Marble style dual-frequency pinpoint lights
                let cluster = (fbm3(p, seed ^ 0x5c17_1168, 2, 34.0, 2.1, 0.5) * 0.5 + 0.5)
                    .clamp(0.0, 1.0);
                let (w1, _) = worley3(p, seed ^ 0x39a1_7742, 150.0);
                let (w2, _) = worley3(p, seed ^ 0x8821_4419, 260.0);
                let pin1 = (1.0 - (w1 * 1.85).clamp(0.0, 1.0)).powf(4.8);
                let pin2 = (1.0 - (w2 * 1.95).clamp(0.0, 1.0)).powf(5.5);
                let corridor =
                    (grid.coastal_shelf[idx] * 0.40 + grid.river_flow[idx] * 0.60).clamp(0.0, 1.0);
                let pop_t = smoothstep(0.40, 0.95, dens);

                let subtle_ambient = pop_t.powi(3) * cluster * (0.04 + corridor * 0.06);
                let urban_pins =
                    pop_t * pop_t * (pin1 * 0.48 + pin2 * 0.30) * (0.35 + cluster * 0.65);
                let corridor_pins = corridor * pop_t * (pin1 * 0.22 + pin2 * 0.16);
                row[x] = (subtle_ambient + urban_pins + corridor_pins).clamp(0.0, 0.72);
            }
            row
        })
        .collect();

    for (y, r) in rows.into_iter().enumerate() {
        let off = y * w;
        intensity[off..off + w].copy_from_slice(&r);
    }

    // Subtle, resolution-aware urban hubs around generated cities with organic outer breakup
    let px_rad = std::f32::consts::PI / h as f32;
    for city in &grid.stats.cities {
        let (peak, sigma_rad) = match city.tier {
            1 => (0.84f32, 0.0085f32.max(px_rad * 1.15)),
            2 => (0.58, 0.0055f32.max(px_rad * 0.85)),
            _ => (0.36, 0.0036f32.max(px_rad * 0.65)),
        };
        let inv_2s2 = 1.0 / (2.0 * sigma_rad * sigma_rad);
        let max_ang = sigma_rad * 2.5;
        let cos_cut = max_ang.cos();
        let cvec = lat_lon_to_vec3(city.lat, city.lon);

        let cy = (((90.0 - city.lat) / 180.0) * h as f32) as isize;
        let cx = ((((city.lon + 180.0) / 360.0) * w as f32) as isize).rem_euclid(w as isize);
        let dy_px = ((max_ang / std::f32::consts::PI) * h as f32).ceil() as isize + 1;
        let lat_cos = city.lat.to_radians().cos().abs().max(0.2);
        let dx_px = (((max_ang / (2.0 * std::f32::consts::PI)) * w as f32) / lat_cos)
            .ceil() as isize
            + 1;
        let dx_clamped = dx_px.min((w / 8) as isize);
        let y0 = (cy - dy_px).max(0) as usize;
        let y1 = (cy + dy_px).min(h as isize - 1) as usize;

        for y in y0..=y1 {
            let lat_rad = (90.0 - ((y as f32 + 0.5) / h as f32) * 180.0).to_radians();
            let row_cos = lat_rad.cos();
            let row_sin = lat_rad.sin();
            for dx in -dx_clamped..=dx_clamped {
                let x = (cx + dx).rem_euclid(w as isize) as usize;
                let idx = y * w + x;
                if grid.elevation_m[idx] <= 0.0 || grid.territory_id[idx] == 0 {
                    continue;
                }
                let p = [row_cos * lon_cos[x], row_sin, row_cos * lon_sin[x]];
                let dp = (p[0] * cvec[0] + p[1] * cvec[1] + p[2] * cvec[2]).clamp(-1.0, 1.0);
                if dp < cos_cut {
                    continue;
                }
                let ang = dp.acos();
                let mut glow = peak * (-(ang * ang) * inv_2s2).exp();
                let radial_t = (ang / (sigma_rad * 1.35)).clamp(0.0, 1.0);
                if radial_t > 0.25 {
                    let n = fbm3(p, seed ^ 0x2c44_91b3, 2, 110.0, 2.0, 0.5) * 0.5 + 0.5;
                    glow *= lerp_f32(
                        1.0,
                        (n * 1.35 - 0.25).clamp(0.0, 1.0),
                        smoothstep(0.25, 0.95, radial_t),
                    );
                }
                if glow > intensity[idx] {
                    intensity[idx] = glow.min(1.0);
                }
            }
        }
    }

    let mut out = Vec::with_capacity(total * 4);
    for &i_val in &intensity {
        if i_val <= 0.004 {
            out.extend_from_slice(&[0, 0, 0, 255]);
            continue;
        }
        let e = i_val.clamp(0.0, 1.0).powf(1.25);
        let hue = if e < 0.55 {
            let t = e / 0.55;
            lerp_rgb_f([210.0, 118.0, 42.0], [248.0, 174.0, 82.0], t)
        } else {
            let t = (e - 0.55) / 0.45;
            lerp_rgb_f([248.0, 174.0, 82.0], [255.0, 228.0, 176.0], t)
        };
        out.push((hue[0] * e).clamp(0.0, 255.0) as u8);
        out.push((hue[1] * e).clamp(0.0, 255.0) as u8);
        out.push((hue[2] * e).clamp(0.0, 255.0) as u8);
        out.push(255);
    }
    out
}

/// Tangent-space RGB normal map with sculpted elevation & eroded valley micro-detail for 3D Planet view.
pub fn render_normalmap_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let has_water = grid.stats.planet_class.has_liquid_water();
    let seed = grid.config.seed;
    let strength = 3.6f32;
    let (lon_cos, lon_sin) = precompute_lon_sincos(w);

    let rows: Vec<Vec<u8>> = (0..h)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (h as f32);
            let lat_rad = (90.0 - v * 180.0).to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();
            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            let mut row = Vec::with_capacity(w * 4);
            for x in 0..w {
                let xm = (x + w - 1) % w;
                let xp = (x + 1) % w;
                let idx = y * w + x;
                let e_c = grid.elevation_m[idx];
                let e_scale = if has_water && e_c < 0.0 { 0.10 } else { 1.0 + grid.erosion[idx] * 0.45 };

                let mut dx = ((grid.elevation_m[y * w + xp] - grid.elevation_m[y * w + xm]) / 2000.0) * strength * e_scale;
                let mut dy = ((grid.elevation_m[yp * w + x] - grid.elevation_m[ym * w + x]) / 2000.0) * strength * e_scale;

                // Subtle micro-relief perturbation on land so 3D sunlight catches rocky texture
                if !has_water || e_c >= 0.0 {
                    let p = [lat_cos * lon_cos[x], lat_sin, lat_cos * lon_sin[x]];
                    let m1 = fbm3(p, seed ^ 0x61a7_9921, 2, 34.0, 2.1, 0.5);
                    let m2 = ridged_fbm3(p, seed ^ 0x72b8_aa32, 2, 28.0) - 0.5;
                    dx += m1 * 0.18 + m2 * 0.16;
                    dy += m1 * 0.14 - m2 * 0.16;
                }

                let nx = -dx;
                let ny = dy;
                let nz = 1.0f32;
                let inv = 1.0 / (nx * nx + ny * ny + nz * nz).sqrt();

                row.push((((nx * inv) * 0.5 + 0.5) * 255.0).clamp(0.0, 255.0) as u8);
                row.push((((ny * inv) * 0.5 + 0.5) * 255.0).clamp(0.0, 255.0) as u8);
                row.push((((nz * inv) * 0.5 + 0.5) * 255.0).clamp(0.0, 255.0) as u8);
                row.push(255);
            }
            row
        })
        .collect();

    let mut out = Vec::with_capacity(w * h * 4);
    for r in rows {
        out.extend(r);
    }
    out
}

pub fn render_heightmap_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let min_e = grid.stats.deepest_trench_m;
    let max_e = grid.stats.highest_peak_m.max(min_e + 1.0);
    let span = max_e - min_e;
    let mut out = Vec::with_capacity(grid.elevation_m.len() * 4);
    for &e in &grid.elevation_m {
        let v = (((e - min_e) / span).clamp(0.0, 1.0) * 255.0) as u8;
        out.push(v);
        out.push(v);
        out.push(v);
        out.push(255);
    }
    out
}

/// Packed GPU physical field A (RGBA8, sent once per planet):
///   R = sqrt coastline-precise elevation (< 128 underwater, >= 128 land)
///   G = temperature normalized linearly from [-90°C..+90°C]
///   B = moisture [0..1]
///   A = slope + erosion rock exposure [0..1]
pub fn render_phys_a_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let w = grid.width as usize;
    let h = grid.height as usize;

    let rows: Vec<Vec<u8>> = (0..h)
        .into_par_iter()
        .map(|y| {
            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            let mut row = Vec::with_capacity(w * 4);
            for x in 0..w {
                let idx = y * w + x;
                let xm = (x + w - 1) % w;
                let xp = (x + 1) % w;

                let elev = grid.elevation_m[idx];
                let e_enc = if elev < 0.0 {
                    0.5 - 0.5 * ((-elev / 7000.0).clamp(0.0, 1.0)).sqrt()
                } else {
                    0.5 + 0.5 * ((elev / 9000.0).clamp(0.0, 1.0)).sqrt()
                };
                // Keep exact coastline separation at byte boundary 128
                let r = if elev < 0.0 {
                    ((e_enc * 255.0).round() as i32).clamp(0, 127) as u8
                } else {
                    ((e_enc * 255.0).round() as i32).clamp(128, 255) as u8
                };

                let t_enc = ((grid.temperature_c[idx] + 90.0) / 180.0).clamp(0.0, 1.0);
                let m_enc = grid.moisture[idx].clamp(0.0, 1.0);

                let dx_m = grid.elevation_m[y * w + xp] - grid.elevation_m[y * w + xm];
                let dy_m = grid.elevation_m[yp * w + x] - grid.elevation_m[ym * w + x];
                let slope_mag = ((dx_m * dx_m + dy_m * dy_m).sqrt() / 1480.0).clamp(0.0, 1.4);
                let er = grid.erosion[idx];
                let rock_exp = (slope_mag * 0.72 + er * 0.42).clamp(0.0, 1.0);

                row.push(r);
                row.push((t_enc * 255.0).clamp(0.0, 255.0) as u8);
                row.push((m_enc * 255.0).clamp(0.0, 255.0) as u8);
                row.push((rock_exp * 255.0).clamp(0.0, 255.0) as u8);
            }
            row
        })
        .collect();

    let mut out = Vec::with_capacity(w * h * 4);
    for r in rows {
        out.extend(r);
    }
    out
}

/// Fast ocean sediment plume diffusion seeded from coastal river mouths.
fn compute_sediment_plumes(grid: &PlanetGrid) -> Vec<f32> {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let mut plume = vec![0.0f32; w * h];
    if !grid.stats.planet_class.has_liquid_water() {
        return plume;
    }

    for y in 0..h {
        let ym = y.saturating_sub(1);
        let yp = (y + 1).min(h - 1);
        for x in 0..w {
            let idx = y * w + x;
            if grid.elevation_m[idx] >= 0.0 {
                continue;
            }
            let xm = (x + w - 1) % w;
            let xp = (x + 1) % w;
            let mut max_mouth = 0.0f32;
            for &(nx, ny) in &[(xm, y), (xp, y), (x, ym), (x, yp)] {
                let nidx = ny * w + nx;
                if grid.elevation_m[nidx] >= 0.0 && grid.river_flow[nidx] > 0.50 {
                    let strength = ((grid.river_flow[nidx] - 0.50) / 0.42).clamp(0.0, 1.0);
                    if strength > max_mouth {
                        max_mouth = strength;
                    }
                }
            }
            if max_mouth > 0.0 {
                plume[idx] = max_mouth;
            }
        }
    }

    let mut next = plume.clone();
    for _pass in 0..4 {
        for y in 0..h {
            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            for x in 0..w {
                let idx = y * w + x;
                let e = grid.elevation_m[idx];
                if e >= 0.0 {
                    next[idx] = 0.0;
                    continue;
                }
                let xm = (x + w - 1) % w;
                let xp = (x + 1) % w;
                let cur = plume[idx];
                let sum = plume[y * w + xm]
                    + plume[y * w + xp]
                    + plume[ym * w + x]
                    + plume[yp * w + x];
                let diffused = sum * 0.235;
                let depth_damp = if e < -1200.0 { 0.72 } else { 0.94 };
                next[idx] = cur.max(diffused * depth_damp).clamp(0.0, 1.0);
            }
        }
        std::mem::swap(&mut plume, &mut next);
    }

    plume
}

/// Packed GPU physical field B (RGBA8, sent once per planet):
///   R = volcanism [0..1]
///   G = land: river_flow [0..1] | ocean: coastal river sediment plume [0..1]
///   B = ice/snow mask matching Rust climate physics [0..1]
///   A = land: hydraulic erosion [0..1] | ocean: coastal_shelf [0..1]
pub fn render_phys_b_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let w = grid.width as usize;
    let h = grid.height as usize;
    let sediment = compute_sediment_plumes(grid);

    let rows: Vec<Vec<u8>> = (0..h)
        .into_par_iter()
        .map(|y| {
            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            let mut row = Vec::with_capacity(w * 4);
            for x in 0..w {
                let idx = y * w + x;
                let xm = (x + w - 1) % w;
                let xp = (x + 1) % w;

                let elev = grid.elevation_m[idx];
                let temp = grid.temperature_c[idx];
                let cont = grid.continentality[idx];
                let near_land = grid.coastal_shelf[idx];
                let volc = grid.volcanism[idx].clamp(0.0, 1.0);

                let (g_val, ice_val, a_val) = if elev < 0.0 {
                    let si = super::climate::sea_ice_factor(temp, cont, near_land, 0.0);
                    (sediment[idx].clamp(0.0, 1.0), si, near_land.clamp(0.0, 1.0))
                } else {
                    let dx_m = grid.elevation_m[y * w + xp] - grid.elevation_m[y * w + xm];
                    let dy_m = grid.elevation_m[yp * w + x] - grid.elevation_m[ym * w + x];
                    let slope = ((dx_m * dx_m + dy_m * dy_m).sqrt() / 1480.0) * 1.68;
                    let snow_t = smoothstep(-2.5, -10.5, temp)
                        .max(smoothstep(3350.0, 4650.0, elev - slope * 520.0));
                    (
                        grid.river_flow[idx].clamp(0.0, 1.0),
                        snow_t.clamp(0.0, 1.0),
                        grid.erosion[idx].clamp(0.0, 1.0),
                    )
                };

                row.push((volc * 255.0).clamp(0.0, 255.0) as u8);
                row.push((g_val * 255.0).clamp(0.0, 255.0) as u8);
                row.push((ice_val * 255.0).clamp(0.0, 255.0) as u8);
                row.push((a_val * 255.0).clamp(0.0, 255.0) as u8);
            }
            row
        })
        .collect();

    let mut out = Vec::with_capacity(w * h * 4);
    for r in rows {
        out.extend(r);
    }
    out
}

pub fn render_specular_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let has_water = grid.stats.planet_class.has_liquid_water();
    let mut out = Vec::with_capacity(grid.elevation_m.len() * 4);
    for (i, &e) in grid.elevation_m.iter().enumerate() {
        let is_shiny = has_water && e < 0.0 && grid.biome_id[i] != BIOME_SEA_ICE;
        let r = if is_shiny { 54u8 } else { 232u8 };
        out.push(r);
        out.push(r);
        out.push(r);
        out.push(255);
    }
    out
}

pub fn render_clouds_rgba(grid: &PlanetGrid) -> Vec<u8> {
    let is_toxic = grid.stats.planet_class == PlanetClass::Toxic;
    let is_volcanic = grid.stats.planet_class == PlanetClass::Volcanic;
    let (cr, cg, cb) = if is_toxic {
        (214u8, 206, 138)
    } else if is_volcanic {
        (160u8, 128, 114)
    } else {
        (240u8, 244, 248)
    };
    let mut out = Vec::with_capacity(grid.cloud_density.len() * 4);
    for &d in &grid.cloud_density {
        let alpha = if d > 0.34 {
            (((d - 0.34) / 0.66).clamp(0.0, 1.0).powf(1.25) * 210.0) as u8
        } else {
            0
        };
        out.push(cr);
        out.push(cg);
        out.push(cb);
        out.push(alpha);
    }
    out
}

/// Renders a satellite thumbnail directly at `tw × th` in parallel
/// instead of rendering the full global map and discarding >95% of pixels.
pub fn render_thumbnail_png(grid: &PlanetGrid, tw: u32, th: u32) -> Vec<u8> {
    let sw = grid.width as usize;
    let sh = grid.height as usize;
    let tw_u = tw as usize;
    let th_u = th as usize;
    let has_water = grid.stats.planet_class.has_liquid_water();
    let planet_class = grid.stats.planet_class;
    let seed = grid.config.seed;
    let (lon_cos, lon_sin) = precompute_lon_sincos(tw_u);

    let rows: Vec<Vec<u8>> = (0..th_u)
        .into_par_iter()
        .map(|y| {
            let sy = (y * sh) / th_u;
            let sym = sy.saturating_sub(1);
            let syp = (sy + 1).min(sh - 1);
            let lat_rad = (90.0 - ((y as f32 + 0.5) / th_u as f32) * 180.0).to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();
            let mut row = Vec::with_capacity(tw_u * 4);

            for x in 0..tw_u {
                let sx = (x * sw) / tw_u;
                let sxm = (sx + sw - 1) % sw;
                let sxp = (sx + 1) % sw;
                let idx = sy * sw + sx;

                let elev = grid.elevation_m[idx];
                let temp = grid.temperature_c[idx];
                let moist = grid.moisture[idx];
                let cont = grid.continentality[idx];
                let near_land = grid.coastal_shelf[idx];
                let river = grid.river_flow[idx];
                let er = grid.erosion[idx];
                let volc = grid.volcanism[idx];

                let dx_m = grid.elevation_m[sy * sw + sxp] - grid.elevation_m[sy * sw + sxm];
                let dy_m = grid.elevation_m[syp * sw + sx] - grid.elevation_m[sym * sw + sx];
                let (shade, slope, tint) = swiss_shade(dx_m, dy_m, 1480.0, 1.68, er);
                let p = [lat_cos * lon_cos[x], lat_sin, lat_cos * lon_sin[x]];

                let (base, micro_bump) = realistic_surface_rgb(
                    planet_class,
                    elev,
                    temp,
                    moist,
                    cont,
                    near_land,
                    slope,
                    river,
                    er,
                    volc,
                    p,
                    seed,
                    false,
                );
                let is_open_water = elev < -8.0
                    && has_water
                    && super::climate::sea_ice_factor(temp, cont, near_land, 0.0) < 0.35;
                let bm = 1.0 + micro_bump * 0.42;
                let sh_rgb = if is_open_water {
                    let s = (0.86 + 0.14 * shade) * bm;
                    [s, s, s]
                } else {
                    [tint[0] * bm, tint[1] * bm, tint[2] * bm]
                };
                row.push((base[0] as f32 * sh_rgb[0]).clamp(0.0, 255.0) as u8);
                row.push((base[1] as f32 * sh_rgb[1]).clamp(0.0, 255.0) as u8);
                row.push((base[2] as f32 * sh_rgb[2]).clamp(0.0, 255.0) as u8);
                row.push(255);
            }
            row
        })
        .collect();

    let mut thumb = Vec::with_capacity(tw_u * th_u * 4);
    for r in rows {
        thumb.extend(r);
    }
    encode_png(&thumb, tw, th)
}

pub fn encode_png(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut buf, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        if let Ok(mut writer) = encoder.write_header() {
            let _ = writer.write_image_data(rgba);
        }
    }
    buf
}
