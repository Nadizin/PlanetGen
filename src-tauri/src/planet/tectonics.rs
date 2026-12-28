use rayon::prelude::*;

use super::noise::{
    cross3, domain_warped_fbm3, dot3, fbm3, lat_lon_to_vec3, normalize3, ridged_fbm3, sub3, Rng,
};
use super::types::{PlanetClass, PlateMeta};

pub struct TectonicOutput {
    pub plates: Vec<PlateMeta>,
    pub elevation_m: Vec<f32>,
    pub erosion: Vec<f32>,
    pub plate_id: Vec<u16>,
    pub tectonic_stress: Vec<f32>,
    pub volcanism: Vec<f32>,
    pub sea_level_m: f32,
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

    let rows: Vec<(Vec<f32>, Vec<u16>, Vec<f32>, Vec<f32>)> = (0..height)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (height as f32);
            let lat = 90.0 - v * 180.0;

            let mut row_elev = Vec::with_capacity(width as usize);
            let mut row_plate = Vec::with_capacity(width as usize);
            let mut row_stress = Vec::with_capacity(width as usize);
            let mut row_volc = Vec::with_capacity(width as usize);

            for x in 0..width {
                let u = (x as f32 + 0.5) / (width as f32);
                let lon = u * 360.0 - 180.0;
                let p = lat_lon_to_vec3(lat, lon);

                // 2-stage geological boundary warping:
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

                // Weighted spherical Voronoi for hierarchical major/medium/microplate sizes
                let mut best_i = 0usize;
                let mut best_eff = f32::INFINITY;
                let mut second_i = 0usize;
                let mut second_eff = f32::INFINITY;

                for (i, pl) in plates.iter().enumerate() {
                    let ang = dot3(pw, pl.center).clamp(-1.0, 1.0).acos();
                    let eff = ang - pl.weight;
                    if eff < best_eff {
                        second_eff = best_eff;
                        second_i = best_i;
                        best_eff = eff;
                        best_i = i;
                    } else if eff < second_eff {
                        second_eff = eff;
                        second_i = i;
                    }
                }

                let border_dist = (second_eff - best_eff).max(0.0);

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
                if shear > 0.25 && convergence.abs() < 0.22 {
                    // Transform fault ridges and linear valleys
                    elev += ((shear - 0.25).min(1.0) * b_sharp) * 420.0 * roughness;
                }
                if convergence > 0.08 {
                    let push = (convergence - 0.08).min(1.4) * b_sharp;
                    if pl1.is_continental && pl2.is_continental {
                        // Himalayan-style mountain belt
                        elev += push * 4900.0 * roughness;
                        volc += push * 0.25;
                    } else if pl1.is_continental != pl2.is_continental {
                        // Subduction zone: Andes-like volcanic arc on continental side, trench on oceanic
                        if pl1.is_continental {
                            let arc_peak = (-(border_dist - 0.055).powi(2) / 0.0028).exp();
                            elev += arc_peak * convergence * 3800.0 * roughness;
                            volc += arc_peak * convergence * 0.92;
                        } else {
                            elev -= push * 3400.0;
                            volc += push * 0.3;
                        }
                    } else {
                        // Island arc + trench
                        let arc = (-(border_dist - 0.04).powi(2) / 0.0020).exp();
                        elev += (arc * 2400.0 - b_sharp * 1800.0) * convergence.min(1.1);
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

                // Organic multi-scale planetary terrain noise (3D sphere = zero polar seams)
                let macro_cont = domain_warped_fbm3(p, cont_seed, 5, 1.85, 0.44);
                let ridged = ridged_fbm3(p, ridge_seed, 5, 3.8);
                let fine = fbm3(p, detail_seed, 4, 10.0, 2.1, 0.52);
                // High-frequency coastline fractal for natural fjords, bays, and island chains
                let coast_detail = fbm3(p, detail_seed ^ 0x8833_22aa, 3, 21.0, 2.15, 0.5);

                elev += macro_cont * 3150.0 * roughness;
                let mountain_mask = ((macro_cont + 0.35) * 1.15).clamp(0.15, 1.0);
                elev += (ridged - 0.28) * 3200.0 * mountain_mask * roughness;
                elev += fine * 560.0 * roughness;
                elev += coast_detail * 230.0 * roughness;

                // Hotspot volcanoes (scattered mantle plumes)
                let hotspot = ridged_fbm3(p, volcanic_seed, 3, 5.2);
                if hotspot > 0.76 {
                    let h = (hotspot - 0.76) / 0.24;
                    let h2 = h * h;
                    let volc_mult = if planet_class == PlanetClass::Volcanic { 1.8 } else { 1.0 };
                    elev += h2 * 3200.0 * volc_mult;
                    volc += h2 * 0.95 * volc_mult;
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
            let shaped = norm.powf(1.24) * 6600.0;
            *e = shaped.min(9200.0);
        } else {
            *e = rel;
        }
    });

    // Fast 2-pass hydraulic valley carving & stream-power erosion on land
    let erosion = apply_hydraulic_erosion(width, height, &mut elevation_m, planet_class);

    TectonicOutput {
        plates,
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
