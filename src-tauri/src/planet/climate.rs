use rayon::prelude::*;

use super::noise::{fbm3, lat_lon_to_vec3, Rng};
use super::types::*;

pub struct ClimateOutput {
    pub temperature_c: Vec<f32>,
    pub moisture: Vec<f32>,
    pub biome_id: Vec<u8>,
    pub river_flow: Vec<f32>,
    pub cloud_density: Vec<f32>,
    pub mass_earth: f32,
    pub radius_km: f32,
    pub radius_earth: f32,
    pub density_g_cm3: f32,
    pub gravity_g: f32,
    pub gravity_m_s2: f32,
    pub escape_velocity_km_s: f32,
    pub orbital_distance_au: f32,
    pub orbital_period_days: f32,
    pub rotation_period_hours: f32,
    pub axial_tilt_deg: f32,
    pub surface_pressure_atm: f32,
    pub albedo: f32,
    pub greenhouse_warming_c: f32,
    pub atmosphere: Vec<GasComponent>,
    pub esi: f32,
}

fn build_atmosphere(planet_class: PlanetClass, rng: &mut Rng) -> (Vec<GasComponent>, f32, f32) {
    let (mut gases, pressure, greenhouse) = match planet_class {
        PlanetClass::Terraformed | PlanetClass::Oceanic | PlanetClass::Supercontinent => {
            let n2 = rng.range_f32(72.0, 80.0);
            let o2 = rng.range_f32(18.5, 24.0);
            let ar = rng.range_f32(0.5, 1.4);
            let co2 = (100.0 - n2 - o2 - ar).max(0.03);
            let pressure = rng.range_f32(0.82, 1.38);
            let greenhouse = rng.range_f32(26.0, 36.0);
            let gases = vec![
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: n2, color: "#38bdf8".into() },
                GasComponent { symbol: "O₂".into(), name: "Oxigênio".into(), percentage: o2, color: "#34d399".into() },
                GasComponent { symbol: "Ar".into(), name: "Argônio".into(), percentage: ar, color: "#818cf8".into() },
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: co2, color: "#f59e0b".into() },
            ];
            (gases, pressure, greenhouse)
        }
        PlanetClass::ColdHabitable => {
            let n2 = rng.range_f32(74.0, 81.0);
            let o2 = rng.range_f32(16.0, 21.0);
            let ar = rng.range_f32(0.5, 1.2);
            let co2 = (100.0 - n2 - o2 - ar).max(0.4);
            let pressure = rng.range_f32(0.70, 1.15);
            let greenhouse = rng.range_f32(20.0, 28.0);
            let gases = vec![
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: n2, color: "#38bdf8".into() },
                GasComponent { symbol: "O₂".into(), name: "Oxigênio".into(), percentage: o2, color: "#34d399".into() },
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: co2, color: "#f59e0b".into() },
                GasComponent { symbol: "Ar".into(), name: "Argônio".into(), percentage: ar, color: "#818cf8".into() },
            ];
            (gases, pressure, greenhouse)
        }
        PlanetClass::MarsTerraformed => {
            let n2 = rng.range_f32(66.0, 74.0);
            let o2 = rng.range_f32(19.0, 25.0);
            let co2 = rng.range_f32(2.5, 7.5);
            let ar = (100.0 - n2 - o2 - co2).max(0.5);
            let pressure = rng.range_f32(0.58, 0.94);
            let greenhouse = rng.range_f32(24.0, 34.0);
            let gases = vec![
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: n2, color: "#38bdf8".into() },
                GasComponent { symbol: "O₂".into(), name: "Oxigênio".into(), percentage: o2, color: "#34d399".into() },
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: co2, color: "#f59e0b".into() },
                GasComponent { symbol: "Ar".into(), name: "Argônio".into(), percentage: ar, color: "#818cf8".into() },
            ];
            (gases, pressure, greenhouse)
        }
        PlanetClass::Arid => {
            let co2 = rng.range_f32(42.0, 68.0);
            let n2 = rng.range_f32(24.0, 44.0);
            let o2 = rng.range_f32(1.0, 6.0);
            let ar = (100.0 - co2 - n2 - o2).max(0.5);
            let pressure = rng.range_f32(0.28, 0.72);
            let greenhouse = rng.range_f32(18.0, 32.0);
            let gases = vec![
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: co2, color: "#f59e0b".into() },
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: n2, color: "#38bdf8".into() },
                GasComponent { symbol: "O₂".into(), name: "Oxigênio".into(), percentage: o2, color: "#34d399".into() },
                GasComponent { symbol: "Ar".into(), name: "Argônio".into(), percentage: ar, color: "#818cf8".into() },
            ];
            (gases, pressure, greenhouse)
        }
        PlanetClass::Volcanic => {
            let co2 = rng.range_f32(55.0, 72.0);
            let so2 = rng.range_f32(14.0, 26.0);
            let n2 = rng.range_f32(6.0, 14.0);
            let h2s = (100.0 - co2 - so2 - n2).max(1.0);
            let pressure = rng.range_f32(2.4, 8.8);
            let greenhouse = rng.range_f32(95.0, 165.0);
            let gases = vec![
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: co2, color: "#f59e0b".into() },
                GasComponent { symbol: "SO₂".into(), name: "Dióxido de Enxofre".into(), percentage: so2, color: "#fb7185".into() },
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: n2, color: "#38bdf8".into() },
                GasComponent { symbol: "H₂S".into(), name: "Sulfeto de Hidrogênio".into(), percentage: h2s, color: "#a3e635".into() },
            ];
            (gases, pressure, greenhouse)
        }
        PlanetClass::Frozen => {
            let n2 = rng.range_f32(82.0, 92.0);
            let ch4 = rng.range_f32(3.0, 9.0);
            let co2 = (100.0 - n2 - ch4).max(1.0);
            let pressure = rng.range_f32(0.18, 0.85);
            let greenhouse = rng.range_f32(6.0, 16.0);
            let gases = vec![
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: n2, color: "#38bdf8".into() },
                GasComponent { symbol: "CH₄".into(), name: "Metano".into(), percentage: ch4, color: "#22d3ee".into() },
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: co2, color: "#f59e0b".into() },
            ];
            (gases, pressure, greenhouse)
        }
        PlanetClass::Barren => {
            let gases = vec![GasComponent {
                symbol: "—".into(),
                name: "Vácuo (Traços)".into(),
                percentage: 100.0,
                color: "#64748b".into(),
            }];
            (gases, 0.0001, 0.0)
        }
        PlanetClass::Toxic => {
            let co2 = rng.range_f32(82.0, 93.0);
            let n2 = rng.range_f32(3.0, 10.0);
            let so2 = (100.0 - co2 - n2).max(1.0);
            let pressure = rng.range_f32(18.0, 88.0);
            let greenhouse = rng.range_f32(280.0, 440.0);
            let gases = vec![
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: co2, color: "#f59e0b".into() },
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: n2, color: "#38bdf8".into() },
                GasComponent { symbol: "SO₂".into(), name: "Ácido / Enxofre".into(), percentage: so2, color: "#a3e635".into() },
            ];
            (gases, pressure, greenhouse)
        }
    };
    let sum: f32 = gases.iter().map(|g| g.percentage).sum();
    if sum > 0.0 {
        for g in &mut gases {
            g.percentage = (g.percentage / sum) * 100.0;
        }
    }
    (gases, pressure, greenhouse)
}

/// Real Earth Similarity Index (ESI) formula (Schulze-Makuch et al. 2011)
pub fn compute_esi(radius_e: f32, density_e: f32, esc_vel_e: f32, temp_k: f32) -> f32 {
    let t_e = 288.15f32;
    let term = |x: f32, x0: f32, w: f32| (1.0 - ((x - x0).abs() / (x + x0))).max(0.0).powf(w / 4.0);
    let esi = term(radius_e, 1.0, 0.57)
        * term(density_e, 1.0, 1.07)
        * term(esc_vel_e, 1.0, 0.70)
        * term(temp_k, t_e, 5.58);
    esi.clamp(0.0, 1.0)
}

fn classify_biome(
    planet_class: PlanetClass,
    elev: f32,
    temp_c: f32,
    moisture: f32,
    volcanism: f32,
) -> u8 {
    match planet_class {
        PlanetClass::Barren => {
            if elev > 4200.0 {
                BIOME_ALPINE
            } else {
                BIOME_CRATERED_ROCK
            }
        }
        PlanetClass::Volcanic => {
            if elev < 0.0 || volcanism > 0.72 {
                BIOME_LAVA_SEA
            } else if volcanism > 0.42 {
                BIOME_VOLCANIC_ASH
            } else {
                BIOME_BASALT_PLAIN
            }
        }
        PlanetClass::Toxic => {
            if elev < 0.0 {
                BIOME_ACID_POOL
            } else if elev > 3400.0 {
                BIOME_VOLCANIC_ASH
            } else {
                BIOME_TOXIC_CRUST
            }
        }
        PlanetClass::Frozen => {
            if elev < 0.0 {
                if temp_c < -12.0 {
                    BIOME_POLAR_ICE
                } else {
                    BIOME_SEA_ICE
                }
            } else if temp_c < -28.0 || elev > 2800.0 {
                BIOME_POLAR_ICE
            } else if elev > 1600.0 {
                BIOME_ALPINE
            } else {
                BIOME_CRYO_PLAIN
            }
        }
        PlanetClass::Arid => {
            if elev < 0.0 {
                if temp_c < -2.0 {
                    BIOME_SEA_ICE
                } else if elev > -500.0 {
                    BIOME_COASTAL_SHELF
                } else {
                    BIOME_OCEAN
                }
            } else if elev > 3900.0 {
                BIOME_SNOW_PEAKS
            } else if elev > 2700.0 {
                BIOME_ALPINE
            } else if moisture > 0.62 && temp_c > 8.0 {
                BIOME_SAVANNA
            } else if moisture > 0.42 && temp_c < 18.0 {
                BIOME_TEMPERATE_PLAIN
            } else if moisture < 0.28 {
                BIOME_ARID_DUNES
            } else {
                BIOME_DESERT
            }
        }
        // Habitable / Terraformed worlds
        _ => {
            if elev < 0.0 {
                if temp_c < -2.2 {
                    BIOME_SEA_ICE
                } else if elev > -320.0 {
                    BIOME_COASTAL_SHELF
                } else if elev > -3200.0 {
                    BIOME_OCEAN
                } else {
                    BIOME_DEEP_OCEAN
                }
            } else if temp_c < -11.0 {
                BIOME_POLAR_ICE
            } else if elev > 4200.0 || (elev > 2900.0 && temp_c < 0.0) {
                BIOME_SNOW_PEAKS
            } else if elev > 2700.0 {
                BIOME_ALPINE
            } else if temp_c < 1.0 {
                BIOME_TUNDRA
            } else if temp_c < 9.5 {
                if moisture > 0.36 {
                    BIOME_BOREAL_FOREST
                } else {
                    BIOME_TUNDRA
                }
            } else if temp_c < 20.5 {
                if moisture < 0.24 {
                    BIOME_DESERT
                } else if moisture < 0.46 {
                    BIOME_TEMPERATE_PLAIN
                } else if moisture < 0.72 {
                    BIOME_TEMPERATE_FOREST
                } else {
                    BIOME_RAINFOREST_TEMP
                }
            } else if moisture < 0.26 {
                BIOME_DESERT
            } else if moisture < 0.50 {
                BIOME_SAVANNA
            } else {
                BIOME_TROPICAL_FOREST
            }
        }
    }
}

/// Computes moisture advection from oceans across zonal wind belts with orographic rain shadow.
fn simulate_moisture(
    width: u32,
    height: u32,
    elevation_m: &[f32],
    temperature_c: &[f32],
    planet_class: PlanetClass,
    moisture_mult: f32,
    seed: u64,
) -> Vec<f32> {
    let w = width as usize;
    let h = height as usize;
    if !planet_class.has_liquid_water() {
        return vec![0.02; w * h];
    }

    let base_scale = match planet_class {
        PlanetClass::Oceanic => 1.25,
        PlanetClass::Arid => 0.42,
        PlanetClass::Frozen => 0.55,
        PlanetClass::MarsTerraformed => 0.85,
        _ => 1.0,
    } * moisture_mult.clamp(0.25, 2.0);

    let noise_seed = seed ^ 0x6789_abcd_ef01_2345;

    let rows: Vec<Vec<f32>> = (0..height)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (height as f32);
            let lat = 90.0 - v * 180.0;
            let abs_lat = lat.abs();

            // ITCZ (equatorial rain belt), subtropical dry belt (~26°), mid-lat storm track (~52°)
            let itcz = (-(abs_lat / 14.0).powi(2)).exp() * 0.42;
            let sub_dry = (-((abs_lat - 26.0) / 11.0).powi(2)).exp() * 0.36;
            let mid_wet = (-((abs_lat - 52.0) / 14.0).powi(2)).exp() * 0.25;
            let lat_belt = (0.48 + itcz - sub_dry + mid_wet).clamp(0.12, 1.0);

            // Prevailing wind direction: trade winds blow E->W (step = -1), westerlies W->E (+1), polar E->W (-1)
            let wind_dir: isize = if abs_lat < 30.0 || abs_lat > 62.0 { -1 } else { 1 };

            let row_offset = (y as usize) * w;
            let mut m_row = vec![0.0f32; w];

            // Wrap twice so moisture advected across the ±180° meridian stays seamless
            let mut vapor = 0.85f32;
            let mut prev_elev = elevation_m[row_offset].max(0.0);
            for step in 0..(w * 2) {
                let ix = if wind_dir > 0 {
                    step % w
                } else {
                    (w * 2 - 1 - step) % w
                };
                let idx = row_offset + ix;
                let elev = elevation_m[idx];
                let temp = temperature_c[idx];

                if elev < 0.0 {
                    let evap = ((temp + 12.0) / 42.0).clamp(0.18, 1.15);
                    vapor = (vapor + 0.14 * evap).min(1.0);
                    prev_elev = 0.0;
                } else {
                    let climb = (elev - prev_elev).max(0.0);
                    let orographic_drop = (climb / 1400.0).clamp(0.0, 0.35);
                    let precip = (0.018 + orographic_drop * 0.65) * vapor;
                    vapor = (vapor - precip).max(0.06);
                    prev_elev = elev;
                }

                if step >= w {
                    let lon = ((ix as f32 + 0.5) / (width as f32)) * 360.0 - 180.0;
                    let p = lat_lon_to_vec3(lat, lon);
                    let weather_n = fbm3(p, noise_seed, 3, 4.2, 2.0, 0.5) * 0.18;
                    let val = (vapor * 0.72 + lat_belt * 0.34 + weather_n) * base_scale;
                    m_row[ix] = val.clamp(0.0, 1.0);
                }
            }
            m_row
        })
        .collect();

    let mut out = Vec::with_capacity(w * h);
    for r in rows {
        out.extend(r);
    }

    // Smooth moisture across latitudes & longitudes (eliminates 1D wind-row streaking)
    let mut tmp = vec![0.0f32; w * h];
    let radius = (h / 42).clamp(3, 12);
    for _pass in 0..3 {
        // Vertical diffusion
        tmp.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            let y0 = y.saturating_sub(radius);
            let y1 = (y + radius).min(h - 1);
            let inv = 1.0 / ((y1 - y0 + 1) as f32);
            for x in 0..w {
                let mut sum = 0.0f32;
                for yy in y0..=y1 {
                    sum += out[yy * w + x];
                }
                row[x] = sum * inv;
            }
        });
        // Horizontal wrap diffusion
        out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            let base = y * w;
            let inv = 1.0 / ((radius * 2 + 1) as f32);
            for x in 0..w {
                let mut sum = 0.0f32;
                for dx in -(radius as isize)..=(radius as isize) {
                    let nx = (x as isize + dx).rem_euclid(w as isize) as usize;
                    sum += tmp[base + nx];
                }
                row[x] = sum * inv;
            }
        });
    }

    out
}

/// Fast steepest-descent flow accumulation for major continental rivers (wraps longitude).
fn simulate_rivers(
    width: u32,
    height: u32,
    elevation_m: &[f32],
    moisture: &[f32],
    planet_class: PlanetClass,
) -> Vec<f32> {
    let w = width as usize;
    let h = height as usize;
    let total = w * h;
    let mut flow = vec![0.0f32; total];
    if !planet_class.has_liquid_water() || planet_class == PlanetClass::Frozen {
        return flow;
    }

    // Collect land cells and sort highest-to-lowest for single-pass drainage routing
    let mut land: Vec<(usize, f32)> = elevation_m
        .iter()
        .enumerate()
        .filter_map(|(i, &e)| if e > 0.0 { Some((i, e)) } else { None })
        .collect();
    land.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    // Seed initial runoff from local moisture
    for &(idx, _) in &land {
        flow[idx] = (moisture[idx] - 0.18).max(0.0);
    }

    for &(idx, elev) in &land {
        let f = flow[idx];
        if f < 0.01 {
            continue;
        }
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
        }
    }

    // Normalize flow via log scale for crisp visual rendering
    let max_flow = flow
        .iter()
        .enumerate()
        .filter(|(i, _)| elevation_m[*i] > 0.0)
        .map(|(_, &v)| v)
        .fold(1.0f32, f32::max);
    let log_max = (1.0 + max_flow).ln().max(1e-4);

    for (i, v) in flow.iter_mut().enumerate() {
        if elevation_m[i] <= 0.0 {
            *v = 0.0;
        } else {
            *v = ((1.0 + *v).ln() / log_max).clamp(0.0, 1.0);
        }
    }

    flow
}

pub fn simulate_climate(
    seed: u64,
    width: u32,
    height: u32,
    planet_class: PlanetClass,
    elevation_m: &[f32],
    volcanism: &[f32],
    temp_offset_c: f32,
    moisture_mult: f32,
) -> ClimateOutput {
    let mut rng = Rng::from_seed(seed ^ 0x611a_7e00_c11f_0002);

    // Physical planetary parameters (Universe Sandbox style)
    let (radius_earth, density_g_cm3, orbital_distance_au, axial_tilt_deg, albedo) =
        match planet_class {
            PlanetClass::Terraformed => (
                rng.range_f32(0.86, 1.24),
                rng.range_f32(4.9, 6.0),
                rng.range_f32(0.88, 1.18),
                rng.range_f32(12.0, 29.0),
                rng.range_f32(0.27, 0.34),
            ),
            PlanetClass::Oceanic => (
                rng.range_f32(0.95, 1.42),
                rng.range_f32(4.3, 5.5),
                rng.range_f32(0.90, 1.20),
                rng.range_f32(8.0, 26.0),
                rng.range_f32(0.24, 0.32),
            ),
            PlanetClass::Supercontinent => (
                rng.range_f32(0.90, 1.32),
                rng.range_f32(5.0, 6.2),
                rng.range_f32(0.86, 1.16),
                rng.range_f32(14.0, 32.0),
                rng.range_f32(0.30, 0.38),
            ),
            PlanetClass::ColdHabitable => (
                rng.range_f32(0.82, 1.25),
                rng.range_f32(4.8, 5.9),
                rng.range_f32(1.12, 1.42),
                rng.range_f32(15.0, 35.0),
                rng.range_f32(0.36, 0.48),
            ),
            PlanetClass::MarsTerraformed => (
                rng.range_f32(0.54, 0.78),
                rng.range_f32(3.8, 4.7),
                rng.range_f32(1.22, 1.56),
                rng.range_f32(18.0, 28.0),
                rng.range_f32(0.24, 0.33),
            ),
            PlanetClass::Arid => (
                rng.range_f32(0.65, 1.12),
                rng.range_f32(4.2, 5.6),
                rng.range_f32(0.76, 1.05),
                rng.range_f32(10.0, 30.0),
                rng.range_f32(0.34, 0.45),
            ),
            PlanetClass::Volcanic => (
                rng.range_f32(0.78, 1.35),
                rng.range_f32(5.1, 6.8),
                rng.range_f32(0.38, 0.72),
                rng.range_f32(4.0, 22.0),
                rng.range_f32(0.14, 0.24),
            ),
            PlanetClass::Frozen => (
                rng.range_f32(0.68, 1.28),
                rng.range_f32(3.2, 4.9),
                rng.range_f32(1.65, 2.95),
                rng.range_f32(12.0, 42.0),
                rng.range_f32(0.56, 0.78),
            ),
            PlanetClass::Barren => (
                rng.range_f32(0.32, 0.76),
                rng.range_f32(3.4, 5.4),
                rng.range_f32(0.58, 1.85),
                rng.range_f32(2.0, 18.0),
                rng.range_f32(0.08, 0.16),
            ),
            PlanetClass::Toxic => (
                rng.range_f32(0.84, 1.22),
                rng.range_f32(4.8, 5.9),
                rng.range_f32(0.62, 0.84),
                rng.range_f32(2.0, 12.0),
                rng.range_f32(0.62, 0.76),
            ),
        };

    let density_earth = density_g_cm3 / 5.514;
    let mass_earth = density_earth * radius_earth.powi(3);
    let radius_km = radius_earth * 6371.0;
    let gravity_g = mass_earth / radius_earth.powi(2);
    let gravity_m_s2 = gravity_g * 9.80665;
    let escape_velocity_km_s = 11.186 * (mass_earth / radius_earth).sqrt();
    let orbital_period_days = 365.256 * orbital_distance_au.powf(1.5);
    let rotation_period_hours = rng.range_f32(14.5, 42.0);

    let (atmosphere, surface_pressure_atm, greenhouse_warming_c) =
        build_atmosphere(planet_class, &mut rng);

    // Stefan-Boltzmann equilibrium temperature (solar-like star, calibrated for habitable realism)
    let eq_temp_c = match planet_class {
        PlanetClass::Terraformed => rng.range_f32(12.5, 17.5),
        PlanetClass::Oceanic => rng.range_f32(14.0, 19.5),
        PlanetClass::Supercontinent => rng.range_f32(12.0, 18.0),
        PlanetClass::ColdHabitable => rng.range_f32(-1.5, 5.5),
        PlanetClass::MarsTerraformed => rng.range_f32(6.5, 13.5),
        PlanetClass::Arid => rng.range_f32(22.0, 34.0),
        PlanetClass::Volcanic => rng.range_f32(190.0, 360.0),
        PlanetClass::Frozen => rng.range_f32(-82.0, -34.0),
        PlanetClass::Barren => rng.range_f32(-48.0, 28.0),
        PlanetClass::Toxic => rng.range_f32(240.0, 420.0),
    } + temp_offset_c;

    // Equator-to-pole contrast moderated by thick atmosphere and axial tilt
    let lat_span = match planet_class {
        PlanetClass::Toxic => 16.0,
        PlanetClass::Volcanic => 42.0,
        PlanetClass::Barren => 115.0,
        PlanetClass::Frozen => 44.0,
        PlanetClass::Oceanic => 42.0,
        _ => (52.0 - (axial_tilt_deg - 23.0) * 0.35).clamp(36.0, 60.0),
    };

    let temp_noise_seed = seed ^ 0x3344_5566_7788_1122;
    let cloud_seed = seed ^ 0xaaaa_5555_1234_9876;

    // Temperature field
    let temp_rows: Vec<Vec<f32>> = (0..height)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (height as f32);
            let lat = 90.0 - v * 180.0;
            let lat_rad = lat.to_radians();
            // cos^1.2 curve yields warm tropics, temperate mid-lats, icy poles
            let insolation = lat_rad.cos().max(0.0).powf(1.22);
            let base_lat_temp = eq_temp_c + (insolation - 0.58) * lat_span;

            let mut row = Vec::with_capacity(width as usize);
            let row_offset = (y as usize) * (width as usize);
            for x in 0..width {
                let u = (x as f32 + 0.5) / (width as f32);
                let lon = u * 360.0 - 180.0;
                let p = lat_lon_to_vec3(lat, lon);
                let idx = row_offset + x as usize;
                let elev = elevation_m[idx];
                let volc = volcanism[idx];

                // Altitude lapse rate (~6.5 °C per km on terrestrial worlds, weaker on airless)
                let lapse = if planet_class.has_atmosphere() { 6.5 } else { 1.5 };
                let alt_cool = (elev.max(0.0) / 1000.0) * lapse;

                // Ocean current / continental weather anomaly
                let anomaly = fbm3(p, temp_noise_seed, 3, 2.8, 2.0, 0.5)
                    * if elev < 0.0 { 5.5 } else { 9.0 };

                // Geothermal heat spikes near active volcanoes / lava seas
                let geo_heat = match planet_class {
                    PlanetClass::Volcanic => {
                        let lava_bonus = if elev < 0.0 { 480.0 } else { 0.0 };
                        volc * 420.0 + lava_bonus
                    }
                    PlanetClass::Toxic => volc * 60.0,
                    _ => {
                        if volc > 0.55 {
                            (volc - 0.55) * 48.0
                        } else {
                            0.0
                        }
                    }
                };

                row.push(base_lat_temp - alt_cool + anomaly + geo_heat);
            }
            row
        })
        .collect();

    let mut temperature_c = Vec::with_capacity((width * height) as usize);
    for r in temp_rows {
        temperature_c.extend(r);
    }

    let moisture = simulate_moisture(
        width,
        height,
        elevation_m,
        &temperature_c,
        planet_class,
        moisture_mult,
        seed,
    );

    let river_flow = simulate_rivers(width, height, elevation_m, &moisture, planet_class);

    // Biome classification + cloud density
    let bio_rows: Vec<(Vec<u8>, Vec<f32>)> = (0..height)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (height as f32);
            let lat = 90.0 - v * 180.0;
            let row_offset = (y as usize) * (width as usize);
            let mut b_row = Vec::with_capacity(width as usize);
            let mut c_row = Vec::with_capacity(width as usize);

            for x in 0..width {
                let idx = row_offset + x as usize;
                let b = classify_biome(
                    planet_class,
                    elevation_m[idx],
                    temperature_c[idx],
                    moisture[idx],
                    volcanism[idx],
                );
                b_row.push(b);

                let cloud = if !planet_class.has_atmosphere() {
                    0.0
                } else {
                    let u = (x as f32 + 0.5) / (width as f32);
                    let lon = u * 360.0 - 180.0;
                    // Swirl coordinates subtly along zonal latitudes for realistic cloud bands
                    let mut p = lat_lon_to_vec3(lat, lon);
                    p[0] *= 1.35;
                    p[2] *= 1.35;
                    let n = fbm3(p, cloud_seed, 4, 2.7, 2.1, 0.52);
                    let raw = match planet_class {
                        PlanetClass::Toxic => 0.72 + n * 0.28,
                        PlanetClass::Volcanic => (n + 0.15) * 0.55,
                        PlanetClass::Arid => (n + moisture[idx] * 0.45 - 0.18) * 0.8,
                        PlanetClass::Frozen => (n + 0.05) * 0.65,
                        _ => (n + moisture[idx] * 0.42 - 0.12) * 1.15,
                    };
                    raw.clamp(0.0, 1.0)
                };
                c_row.push(cloud);
            }
            (b_row, c_row)
        })
        .collect();

    let mut biome_id = Vec::with_capacity((width * height) as usize);
    let mut cloud_density = Vec::with_capacity((width * height) as usize);
    for (br, cr) in bio_rows {
        biome_id.extend(br);
        cloud_density.extend(cr);
    }

    let mean_temp_c = temperature_c.iter().copied().sum::<f32>() / (temperature_c.len() as f32);
    let esi = compute_esi(
        radius_earth,
        density_earth,
        escape_velocity_km_s / 11.186,
        (mean_temp_c + 273.15).max(1.0),
    );

    ClimateOutput {
        temperature_c,
        moisture,
        biome_id,
        river_flow,
        cloud_density,
        mass_earth,
        radius_km,
        radius_earth,
        density_g_cm3,
        gravity_g,
        gravity_m_s2,
        escape_velocity_km_s,
        orbital_distance_au,
        orbital_period_days,
        rotation_period_hours,
        axial_tilt_deg,
        surface_pressure_atm,
        albedo,
        greenhouse_warming_c,
        atmosphere,
        esi,
    }
}
