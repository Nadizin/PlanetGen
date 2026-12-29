use rayon::prelude::*;

use super::noise::{
    cross3, domain_warped_fbm3, dot3, fbm3, normalize3, precompute_lon_sincos, ridged_fbm3, sub3,
    Rng,
};
use super::types::{HotspotInfo, PlanetClass, PlateMeta};

pub struct TectonicOutput {
    pub plates: Vec<PlateMeta>,
    pub hotspots: Vec<HotspotInfo>,
    pub elevation_m: Vec<f32>,
    pub erosion: Vec<f32>,
    pub plate_id: Vec<u16>,
    pub tectonic_stress: Vec<f32>,
    pub volcanism: Vec<f32>,
    pub sea_level_m: f32,
}

struct HotspotEdifice {
    center: [f32; 3],
    radius: f32,
    height_m: f32,
    volcanism: f32,
    is_head: bool,
    cos_cutoff: f32,
}

#[inline]
fn smoothstep_local(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0).max(1e-6)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// 2-stage warped weighted Voronoi lookup shared between grid generation and mantle-plume placement.
fn find_plate_at(
    p: [f32; 3],
    plates: &[PlateMeta],
    warp_seed: u64,
    max_weight: f32,
) -> (usize, usize, f32) {
    // Stage 1: sweeping macro arcuate curvature (trenches & continental arcs)
    let w1x = fbm3(p, warp_seed, 3, 1.65, 2.05, 0.5) * 0.25;
    let w1y = fbm3(p, warp_seed ^ 0x2222, 3, 1.65, 2.05, 0.5) * 0.25;
    let w1z = fbm3(p, warp_seed ^ 0x4444, 3, 1.65, 2.05, 0.5) * 0.25;
    let p_arc = normalize3([p[0] + w1x, p[1] + w1y, p[2] + w1z]);

    // Stage 2: meso stepped fracture & transform-fault shear offsets
    let w2x = fbm3(p_arc, warp_seed ^ 0x6611, 3, 5.4, 2.1, 0.5) * 0.075;
    let w2y = fbm3(p_arc, warp_seed ^ 0x7722, 3, 5.4, 2.1, 0.5) * 0.075;
    let w2z = fbm3(p_arc, warp_seed ^ 0x8833, 3, 5.4, 2.1, 0.5) * 0.075;
    let pw = normalize3([p_arc[0] + w2x, p_arc[1] + w2y, p_arc[2] + w2z]);

    let mut best_i = 0usize;
    let mut best_eff = f32::INFINITY;
    let mut second_i = 0usize;
    let mut second_eff = f32::INFINITY;
    let mut cutoff_dot = -2.0f32;

    for (i, pl) in plates.iter().enumerate() {
        let d = dot3(pw, pl.center).clamp(-1.0, 1.0);
        if d <= cutoff_dot {
            continue;
        }
        let ang = d.acos();
        let eff = ang - pl.weight;
        if eff < best_eff {
            second_eff = best_eff;
            second_i = best_i;
            best_eff = eff;
            best_i = i;
            let max_ang = second_eff + max_weight;
            cutoff_dot = if max_ang < std::f32::consts::PI {
                max_ang.cos()
            } else {
                -2.0
            };
        } else if eff < second_eff {
            second_eff = eff;
            second_i = i;
            let max_ang = second_eff + max_weight;
            cutoff_dot = if max_ang < std::f32::consts::PI {
                max_ang.cos()
            } else {
                -2.0
            };
        }
    }

    (best_i, second_i, (second_eff - best_eff).max(0.0))
}

fn generate_hotspot_name(rng: &mut Rng, existing: &[HotspotInfo]) -> String {
    const ROOTS: &[&str] = &[
        "Kila", "Pele", "Vestra", "Thar", "Orea", "Nera", "Calda", "Surt",
        "Erebus", "Tamu", "Azor", "Mauna", "Hekla", "Etna", "Bora", "Vula",
        "Krak", "Toba", "Sama", "Laki", "Fogo", "Toro", "Mora", "Aira",
    ];
    const SUFFIXES: &[&str] = &[
        "", "ia", "on", "is", "os", "ar", "en", "a",
    ];
    for _ in 0..24 {
        let root = ROOTS[rng.range_usize(0, ROOTS.len())];
        let suf = SUFFIXES[rng.range_usize(0, SUFFIXES.len())];
        let cand = if suf.is_empty() || root.len() >= 6 {
            root.to_string()
        } else {
            format!("{}{}", root, suf)
        };
        if !existing.iter().any(|h| h.name == cand) {
            return cand;
        }
    }
    let root = ROOTS[rng.range_usize(0, ROOTS.len())];
    format!("{} {}", root, existing.len() + 1)
}

fn generate_hotspots(
    rng: &mut Rng,
    count: usize,
    plates: &[PlateMeta],
    planet_class: PlanetClass,
    warp_seed: u64,
) -> (Vec<HotspotInfo>, Vec<HotspotEdifice>) {
    let effective = count.min(20);
    if effective == 0 || planet_class == PlanetClass::Barren || plates.is_empty() {
        return (Vec::new(), Vec::new());
    }

    let mut heads: Vec<[f32; 3]> = Vec::with_capacity(effective);
    for _ in 0..effective {
        let mut chosen = rng.random_unit_vec3();
        for attempt in 0..80 {
            let cand = rng.random_unit_vec3();
            let ok = heads
                .iter()
                .all(|h| dot3(*h, cand).clamp(-1.0, 1.0).acos() >= 0.30);
            if ok || attempt == 79 {
                chosen = cand;
                break;
            }
        }
        heads.push(chosen);
    }

    let mut infos = Vec::with_capacity(effective);
    let mut edifices = Vec::new();
    let volc_scale = if planet_class == PlanetClass::Volcanic { 1.25 } else { 1.0 };

    let max_weight = plates
        .iter()
        .map(|p| p.weight)
        .fold(f32::NEG_INFINITY, f32::max);

    for (idx, head_pos) in heads.into_iter().enumerate() {
        let (plate_idx, _, _) = find_plate_at(head_pos, plates, warp_seed, max_weight);
        let pl = &plates[plate_idx];
        let is_oceanic = !pl.is_continental;

        let mut dir_fallback = cross3(pl.euler_pole, head_pos);
        let mag = dot3(dir_fallback, dir_fallback).sqrt();
        if mag < 1e-4 {
            let rand_v = rng.random_unit_vec3();
            dir_fallback = normalize3(cross3(rand_v, head_pos));
        } else {
            dir_fallback = [dir_fallback[0] / mag, dir_fallback[1] / mag, dir_fallback[2] / mag];
        }

        let chain_length = rng.range_usize(4, 9) as u8;
        let intensity = (rng.range_f32(0.68, 1.0) * volc_scale).clamp(0.4, 1.0);
        let base_r = if is_oceanic {
            rng.range_f32(0.020, 0.032)
        } else {
            rng.range_f32(0.028, 0.044)
        };
        let head_h = if is_oceanic {
            rng.range_f32(4100.0, 5600.0) * intensity
        } else {
            rng.range_f32(1450.0, 2550.0) * intensity
        };
        let step_rad = rng.range_f32(0.032, 0.048);

        let mut pos = head_pos;
        for k in 0..chain_length {
            let decay = 0.72f32.powi(k as i32);
            let radius = base_r * 0.86f32.powi(k as i32).max(0.45);
            let height_m = head_h * decay;
            let volcanism = if k == 0 {
                (0.84 + 0.16 * intensity).min(1.0)
            } else {
                (0.48 * 0.42f32.powi((k - 1) as i32)).clamp(0.0, 0.6)
            };

            edifices.push(HotspotEdifice {
                center: pos,
                radius,
                height_m,
                volcanism,
                is_head: k == 0,
                cos_cutoff: (radius * 2.75).cos(),
            });

            // Advance along plate's rigid-body motion vector so older volcanoes trail downstream
            let local_v = cross3(pl.euler_pole, pos);
            let lv_mag = dot3(local_v, local_v).sqrt();
            let step_dir = if lv_mag >= 1e-4 {
                [local_v[0] / lv_mag, local_v[1] / lv_mag, local_v[2] / lv_mag]
            } else {
                dir_fallback
            };
            let jitter = rng.range_f32(0.85, 1.18);
            let d = step_rad * jitter;
            pos = normalize3([
                pos[0] + step_dir[0] * d,
                pos[1] + step_dir[1] * d,
                pos[2] + step_dir[2] * d,
            ]);
        }

        let lat = head_pos[1].clamp(-1.0, 1.0).asin().to_degrees();
        let lon = head_pos[2].atan2(head_pos[0]).to_degrees();
        let name = generate_hotspot_name(rng, &infos);

        infos.push(HotspotInfo {
            id: (idx + 1) as u16,
            name,
            lat,
            lon,
            is_oceanic,
            intensity,
            chain_length,
        });
    }

    (infos, edifices)
}

struct Crater {
    center: [f32; 3],
    radius: f32,
    depth: f32,
}

fn generate_plates(
    rng: &mut Rng,
    count: usize,
    planet_class: PlanetClass,
) -> Vec<PlateMeta> {
    let target_cont = ((count as f32) * planet_class.continental_fraction()).round() as usize;
    let target_cont = target_cont.clamp(1, count.saturating_sub(1).max(1));

    // For Supercontinent, bias continental plate seeds toward one random hemisphere axis
    let super_axis = rng.random_unit_vec3();

    let mut centers: Vec<[f32; 3]> = Vec::with_capacity(count);
    let mut attempts = 0;
    while centers.len() < count && attempts < count * 80 {
        attempts += 1;
        let cand = rng.random_unit_vec3();
        let min_sep = (2.2 / (count as f32).sqrt()).clamp(0.28, 0.72);
        let ok = centers.iter().all(|c| {
            let d = dot3(*c, cand).clamp(-1.0, 1.0);
            d.acos() >= min_sep
        });
        if ok || attempts > count * 50 {
            centers.push(cand);
        }
    }

    // Decide which plates are continental
    let mut is_cont = vec![false; centers.len()];
    if planet_class == PlanetClass::Supercontinent {
        let mut order: Vec<(usize, f32)> = centers
            .iter()
            .enumerate()
            .map(|(i, c)| (i, dot3(*c, super_axis) + rng.range_f32(-0.25, 0.25)))
            .collect();
        order.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        for (idx, _) in order.into_iter().take(target_cont) {
            is_cont[idx] = true;
        }
    } else if planet_class == PlanetClass::MarsTerraformed {
        // Classic dichotomy: southern highlands, northern ocean basin
        let mut order: Vec<(usize, f32)> = centers
            .iter()
            .enumerate()
            .map(|(i, c)| (i, -c[1] + rng.range_f32(-0.35, 0.35)))
            .collect();
        order.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        for (idx, _) in order.into_iter().take(target_cont) {
            is_cont[idx] = true;
        }
    } else {
        let mut indices: Vec<usize> = (0..centers.len()).collect();
        // Fisher-Yates shuffle
        for i in (1..indices.len()).rev() {
            let j = rng.range_usize(0, i + 1);
            indices.swap(i, j);
        }
        for idx in indices.into_iter().take(target_cont) {
            is_cont[idx] = true;
        }
    }

    // Assign hierarchical power-law plate sizes:
    // ~38% major plates, ~37% medium plates, ~25% microplates (Nazca/Caribbean-like wedges)
    let mut size_roles: Vec<f32> = Vec::with_capacity(centers.len());
    for i in 0..centers.len() {
        let frac = (i as f32) / (centers.len().max(1) as f32);
        let weight = if frac < 0.38 {
            rng.range_f32(0.15, 0.25)
        } else if frac < 0.75 {
            rng.range_f32(-0.02, 0.08)
        } else {
            rng.range_f32(-0.18, -0.07)
        };
        size_roles.push(weight);
    }
    // Shuffle weights so plate sizes distribute naturally across the sphere
    for i in (1..size_roles.len()).rev() {
        let j = rng.range_usize(0, i + 1);
        size_roles.swap(i, j);
    }

    let mut plates = Vec::with_capacity(centers.len());
    for (i, center) in centers.into_iter().enumerate() {
        // Rigid-body spherical motion via Euler pole: v(p) = euler_pole x p
        let euler_axis = rng.random_unit_vec3();
        let angular_speed = rng.range_f32(0.45, 1.15);
        let euler_pole = [
            euler_axis[0] * angular_speed,
            euler_axis[1] * angular_speed,
            euler_axis[2] * angular_speed,
        ];
        // Representative tangent velocity at plate center (kept for metadata compatibility)
        let velocity = cross3(euler_pole, center);
        let cont = is_cont[i];
        let base_height = if cont {
            rng.range_f32(450.0, 1450.0)
        } else {
            rng.range_f32(-4200.0, -2400.0)
        };

        // Restrained cartographic hues for tectonic plate layer
        let hue = ((i as f32) * 137.508) % 360.0;
        let sat = if cont { 0.44 } else { 0.40 };
        let val = if cont { 0.76 } else { 0.44 };
        let color = hsv_to_rgb(hue, sat, val);

        plates.push(PlateMeta {
            id: i as u16,
            is_continental: cont,
            center,
            velocity,
            euler_pole,
            weight: size_roles[i],
            base_height,
            color,
        });
    }

    plates
}

fn hsv_to_rgb(h: f32, s: f32, v: f32) -> [u8; 3] {
    let c = v * s;
    let x = c * (1.0 - (((h / 60.0) % 2.0) - 1.0).abs());
    let m = v - c;
    let (r, g, b) = match h as u32 {
        0..=59 => (c, x, 0.0),
        60..=119 => (x, c, 0.0),
        120..=179 => (0.0, c, x),
        180..=239 => (0.0, x, c),
        240..=299 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    [
        ((r + m) * 255.0).clamp(0.0, 255.0) as u8,
        ((g + m) * 255.0).clamp(0.0, 255.0) as u8,
        ((b + m) * 255.0).clamp(0.0, 255.0) as u8,
    ]
}

fn generate_craters(rng: &mut Rng, planet_class: PlanetClass) -> Vec<Crater> {
    let count = match planet_class {
        PlanetClass::Barren => 95,
        PlanetClass::MarsTerraformed => 26,
        PlanetClass::Frozen => 20,
        PlanetClass::Arid => 18,
        PlanetClass::Volcanic => 14,
        _ => 0,
    };
    let mut craters = Vec::with_capacity(count);
    for _ in 0..count {
        let r = rng.range_f32(0.0, 1.0);
        // Power-law distribution: mostly small craters, a few large basins
        let radius = 0.025 + r.powf(3.0) * 0.16;
        let depth = 350.0 + (radius / 0.185) * 1850.0;
        craters.push(Crater {
            center: rng.random_unit_vec3(),
            radius,
            depth,
        });
    }
    craters
}

pub fn simulate_tectonics(
    seed: u64,
    width: u32,
    height: u32,
    planet_class: PlanetClass,
    plate_count: u32,
    hotspot_count: u32,
    roughness: f32,
    sea_level_offset: f32,
) -> TectonicOutput {
    let mut rng = Rng::from_seed(seed ^ 0x7ec7_0a1c_5eed_0001);
    let plates = generate_plates(&mut rng, plate_count.clamp(6, 28) as usize, planet_class);
    let craters = generate_craters(&mut rng, planet_class);
    let total = (width as usize) * (height as usize);
    let roughness = roughness.clamp(0.4, 2.0);
    let warp_seed = seed ^ 0x4b1d_93e7_11aa_22cc;
    let cont_seed = seed ^ 0x11aa_bb22_cc33_dd44;
    let ridge_seed = seed ^ 0x55ee_ff66_7788_9900;
    let detail_seed = seed ^ 0xdead_beef_cafe_babe;
    let volcanic_seed = seed ^ 0x0f0f_a5a5_5a5a_f0f0;
    let (hotspots, edifices) =
        generate_hotspots(&mut rng, hotspot_count as usize, &plates, planet_class, warp_seed);
    let max_weight = plates
        .iter()
        .map(|p| p.weight)
        .fold(f32::NEG_INFINITY, f32::max);
    let (lon_cos, lon_sin) = precompute_lon_sincos(width as usize);

    let rows: Vec<(Vec<f32>, Vec<u16>, Vec<f32>, Vec<f32>)> = (0..height)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (height as f32);
            let lat_rad = (90.0 - v * 180.0).to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();

            let mut row_elev = Vec::with_capacity(width as usize);
            let mut row_plate = Vec::with_capacity(width as usize);
            let mut row_stress = Vec::with_capacity(width as usize);
            let mut row_volc = Vec::with_capacity(width as usize);

            for x in 0..width {
                let xi = x as usize;
                let p = [lat_cos * lon_cos[xi], lat_sin, lat_cos * lon_sin[xi]];

                let (best_i, second_i, border_dist) =
                    find_plate_at(p, &plates, warp_seed, max_weight);

                let pl1 = &plates[best_i];
                let pl2 = &plates[second_i];

                // Local rigid-body velocity from Euler poles: v(p) = omega x p
                let v1 = cross3(pl1.euler_pole, p);
                let v2 = cross3(pl2.euler_pole, p);
                let rel_vel = sub3(v1, v2);

                // Tangent boundary normal on sphere pointing from plate 1 toward plate 2
                let raw_diff = sub3(pl2.center, pl1.center);
                let radial = dot3(raw_diff, p);
                let tangent_diff = [
                    raw_diff[0] - p[0] * radial,
                    raw_diff[1] - p[1] * radial,
                    raw_diff[2] - p[2] * radial,
                ];
                let b_normal = normalize3(tangent_diff);
                // Naturally varies along boundary between convergent, transform shear, and divergent!
                let convergence = dot3(rel_vel, b_normal);
                let shear_vec = cross3(rel_vel, b_normal);
                let shear = (dot3(shear_vec, shear_vec)).sqrt();

                // Smooth boundary factor
                let b_width = 0.16;
                let b_factor = (1.0 - (border_dist / b_width)).max(0.0);
                let b_sharp = b_factor * b_factor;

                let stress = convergence * b_sharp;

                // Blend base plate height gently across boundary to avoid cliff artifacts
                let mut elev = pl1.base_height;
                if border_dist < 0.10 {
                    let t = 0.5 * (1.0 - border_dist / 0.10);
                    elev = elev * (1.0 - t) + pl2.base_height * t;
                }

                // Orogeny / trenches / mid-ocean ridges / transform shear fracture lines
                let mut volc = 0.0f32;
                let mut tectonic_orogeny = 0.0f32;
                if shear > 0.25 && convergence.abs() < 0.22 {
                    // Transform fault ridges and linear valleys
                    elev += ((shear - 0.25).min(1.0) * b_sharp) * 420.0 * roughness;
                }
                if convergence > 0.08 {
                    let push = (convergence - 0.08).min(1.4) * b_sharp;
                    if pl1.is_continental && pl2.is_continental {
                        // Himalayan-style mountain belt
                        elev += push * 4900.0 * roughness;
                        tectonic_orogeny = tectonic_orogeny.max(push * 1.15);
                        volc += push * 0.25;
                    } else if pl1.is_continental != pl2.is_continental {
                        // Subduction zone: Andes-like volcanic arc on continental side, trench on oceanic
                        if pl1.is_continental {
                            let arc_peak = (-(border_dist - 0.055).powi(2) / 0.0028).exp();
                            elev += arc_peak * convergence * 3800.0 * roughness;
                            tectonic_orogeny = tectonic_orogeny.max(arc_peak * convergence * 1.05);
                            volc += arc_peak * convergence * 0.92;
                        } else {
                            elev -= push * 3400.0;
                            volc += push * 0.3;
                        }
                    } else {
                        // Island arc + trench
                        let arc = (-(border_dist - 0.04).powi(2) / 0.0020).exp();
                        elev += (arc * 2400.0 - b_sharp * 1800.0) * convergence.min(1.1);
                        tectonic_orogeny = tectonic_orogeny.max(arc * convergence * 0.75);
                        volc += arc * convergence * 0.72;
                    }
                } else if convergence < -0.08 {
                    // Divergent mid-ocean ridge or continental rift
                    let pull = (-convergence - 0.08).min(1.4) * b_sharp;
                    if pl1.is_continental && pl2.is_continental {
                        elev -= pull * 1900.0;
                        volc += pull * 0.55;
                    } else {
                        elev += pull * 1550.0;
                        volc += pull * 0.45;
                    }
                }

                // Broad sweeping continents & basins (3D sphere = zero polar seams)
                let macro_cont = domain_warped_fbm3(p, cont_seed, 4, 1.65, 0.42);
                elev += macro_cont * 2900.0 * roughness;

                // Sparse ancient eroded fold belts (Appalachian / Ural style)
                let belt_raw = ridged_fbm3(p, ridge_seed ^ 0x1357_2468, 3, 1.55);
                let ancient_belt =
                    smoothstep_local(0.68, 0.90, belt_raw) * if pl1.is_continental { 0.55 } else { 0.0 };

                // Confine dramatic ridged mountain chains to convergent orogenies & ancient fold belts
                let mountain_zone = (tectonic_orogeny * 1.15 + ancient_belt).clamp(0.0, 1.0);
                if mountain_zone > 0.005 {
                    let ridged = ridged_fbm3(p, ridge_seed, 4, 3.3);
                    elev += (ridged - 0.18).max(0.0) * 2950.0 * mountain_zone * roughness;
                }

                // Gentle rolling terrain on plains, stronger texture inside mountain belts
                let fine = fbm3(p, detail_seed, 3, 7.5, 2.05, 0.48);
                elev += fine * (110.0 + mountain_zone * 420.0) * roughness;

                // Gate high-frequency coastline fractal strictly to shoreline band so inland plains stay clean
                let coast_band = 1.0 - ((elev + 250.0).abs() / 950.0).clamp(0.0, 1.0);
                if coast_band > 0.01 {
                    let coast_detail = fbm3(p, detail_seed ^ 0x8833_22aa, 3, 19.0, 2.15, 0.5);
                    elev += coast_detail * 220.0 * coast_band * roughness;
                }

                // Discrete mantle-plume hotspots (curved volcanic island/seamount trails & calderas)
                for ed in &edifices {
                    let d = dot3(p, ed.center);
                    if d > ed.cos_cutoff {
                        let ang = d.clamp(-1.0, 1.0).acos();
                        let t = ang / ed.radius;
                        if t < 2.6 {
                            let flank =
                                1.0 + fbm3(p, volcanic_seed ^ 0x9933, 2, 18.0, 2.0, 0.5) * 0.22;
                            let mut cone = (-(t * t) / 1.15).exp() * flank;
                            if ed.is_head && t < 0.28 {
                                cone -= (1.0 - (t / 0.28).powi(2)) * 0.14;
                            }
                            elev += cone.max(0.0) * ed.height_m;
                            volc = (volc + (-(t * t) / 0.65).exp() * ed.volcanism).min(1.0);
                        }
                    }
                }

                if planet_class == PlanetClass::Volcanic {
                    // Extra widespread geothermal / lava rift activity
                    let v_noise = fbm3(p, volcanic_seed ^ 0x7777, 3, 4.0, 2.0, 0.5);
                    if v_noise > 0.25 {
                        volc += (v_noise - 0.25) * 0.8;
                    }
                }

                // Procedural impact craters (Barren, Mars, Arid, Frozen, Volcanic)
                if !craters.is_empty() {
                    for c in &craters {
                        let d = dot3(p, c.center);
                        if d > 0.965 {
                            let ang = d.clamp(-1.0, 1.0).acos();
                            if ang < c.radius * 1.32 {
                                let t = ang / c.radius;
                                if t < 0.82 {
                                    // Smooth parabolic bowl
                                    let bowl = 1.0 - (t / 0.82).powi(2);
                                    elev -= bowl * c.depth;
                                } else if t < 1.18 {
                                    // Raised crater rim
                                    let rim_t = (t - 0.96) / 0.22;
                                    let rim = (1.0 - rim_t * rim_t).max(0.0);
                                    elev += rim * c.depth * 0.32;
                                }
                            }
                        }
                    }
                }

                // Gentle continental shelf sharpening for realistic coastlines
                row_elev.push(elev);
                row_plate.push(pl1.id);
                row_stress.push(stress.clamp(-1.5, 1.5));
                row_volc.push(volc.clamp(0.0, 1.0));
            }

            (row_elev, row_plate, row_stress, row_volc)
        })
        .collect();

    let mut elevation_m = Vec::with_capacity(total);
    let mut plate_id = Vec::with_capacity(total);
    let mut tectonic_stress = Vec::with_capacity(total);
    let mut volcanism = Vec::with_capacity(total);

    for (re, rp, rs, rv) in rows {
        elevation_m.extend(re);
        plate_id.extend(rp);
        tectonic_stress.extend(rs);
        volcanism.extend(rv);
    }

    // Calibrate sea_level_m using quantile matching so water coverage is realistic
    let target_water = (planet_class.base_water_ratio() + sea_level_offset).clamp(0.0, 0.96);
    let sea_level_m = if target_water <= 0.001 {
        let min_e = elevation_m.iter().copied().fold(f32::INFINITY, f32::min);
        min_e - 10.0
    } else {
        let mut sorted: Vec<f32> = elevation_m.iter().copied().step_by(2).collect();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let idx = ((sorted.len() as f32 - 1.0) * target_water).round() as usize;
        sorted[idx.min(sorted.len().saturating_sub(1))]
    };

    // Re-center elevation so sea level sits cleanly at 0m and apply realistic hypsometric curve:
    // broad fertile coastal plains contrasting sharply with serrated mountain chains.
    elevation_m.par_iter_mut().for_each(|e| {
        let rel = *e - sea_level_m;
        if rel > 0.0 {
            let norm = (rel / 6200.0).max(0.0);
            // Flatten lowlands slightly while keeping high ridges tall and dramatic
            let shaped = norm.powf(1.28) * 6800.0;
            *e = shaped.min(9200.0);
        } else {
            *e = rel;
        }
    });

    // Fast 2-pass hydraulic valley carving & stream-power erosion on land
    let erosion = apply_hydraulic_erosion(width, height, &mut elevation_m, planet_class);

    TectonicOutput {
        plates,
        hotspots,
        elevation_m,
        erosion,
        plate_id,
        tectonic_stress,
        volcanism,
        sea_level_m: 0.0,
    }
}

/// Fast multi-pass steepest-descent drainage erosion carving dendritic valleys and gorges.
/// Returns a normalized `[0..1]` erosion/valley mask for renderer ambient occlusion and canyon walls.
fn apply_hydraulic_erosion(
    width: u32,
    height: u32,
    elevation_m: &mut [f32],
    planet_class: PlanetClass,
) -> Vec<f32> {
    let w = width as usize;
    let h = height as usize;
    let total = w * h;
    let mut erosion = vec![0.0f32; total];

    if planet_class == PlanetClass::Barren || !planet_class.has_atmosphere() {
        return erosion;
    }

    let strength = match planet_class {
        PlanetClass::Arid => 115.0,
        PlanetClass::MarsTerraformed => 95.0,
        PlanetClass::Volcanic => 65.0,
        PlanetClass::Frozen => 55.0,
        _ => 135.0,
    };

    for _pass in 0..2 {
        let mut land: Vec<(usize, f32)> = elevation_m
            .iter()
            .enumerate()
            .filter_map(|(i, &e)| if e > 8.0 { Some((i, e)) } else { None })
            .collect();
        land.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

        let mut flow = vec![0.0f32; total];
        for &(idx, e) in &land {
            // Orographic bias: higher terrain collects more runoff
            flow[idx] = 0.6 + (e / 4200.0).clamp(0.0, 1.4);
        }

        for &(idx, elev) in &land {
            let f = flow[idx];
            let x = idx % w;
            let y = idx / w;
            let mut best_idx = idx;
            let mut best_elev = elev;

            for dy in -1isize..=1 {
                let ny = y as isize + dy;
                if ny < 0 || ny >= h as isize {
                    continue;
                }
                for dx in -1isize..=1 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let nx = (x as isize + dx).rem_euclid(w as isize) as usize;
                    let nidx = (ny as usize) * w + nx;
                    let ne = elevation_m[nidx];
                    if ne < best_elev {
                        best_elev = ne;
                        best_idx = nidx;
                    }
                }
            }

            if best_idx != idx {
                flow[best_idx] += f;
                let drop = elev - best_elev;
                if drop > 12.0 {
                    let carve = (strength * f.powf(0.42) * (drop / 950.0).clamp(0.08, 1.2))
                        .min(drop * 0.42);
                    elevation_m[idx] -= carve;
                    // Deposit gentle sediment at foot of steep slopes
                    if elevation_m[best_idx] > 4.0 {
                        elevation_m[best_idx] += carve * 0.14;
                    }
                    erosion[idx] += carve;
                }
            }
        }
    }

    let max_er = erosion.iter().copied().fold(1.0f32, f32::max);
    let log_max = (1.0 + max_er).ln().max(1e-4);
    for v in &mut erosion {
        *v = ((1.0 + *v).ln() / log_max).clamp(0.0, 1.0);
    }
    erosion
}
