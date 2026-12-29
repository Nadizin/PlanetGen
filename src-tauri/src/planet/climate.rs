use rayon::prelude::*;

use super::noise::{fbm3, lat_lon_to_vec3, precompute_lon_sincos, Rng};
use super::types::*;

pub struct ClimateOutput {
    pub temperature_c: Vec<f32>,
    pub moisture: Vec<f32>,
    pub wind_u: Vec<f32>,
    pub wind_v: Vec<f32>,
    pub orographic_effect: Vec<f32>,
    pub wind_field: Vec<WindVector>,
    pub continentality: Vec<f32>,
    pub coastal_shelf: Vec<f32>,
    pub biome_id: Vec<u8>,
    pub river_flow: Vec<f32>,
    pub river_segments: Vec<RiverSegment>,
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
    pub star: StarInfo,
    pub is_habitable_effective: bool,
    pub esi: f32,
}

fn spectral_class_from_temp(temp_k: f32) -> &'static str {
    if temp_k >= 7500.0 {
        "A"
    } else if temp_k >= 6000.0 {
        "F"
    } else if temp_k >= 5200.0 {
        "G"
    } else if temp_k >= 3700.0 {
        "K"
    } else {
        "M"
    }
}

fn blackbody_color_hex(temp_k: f32) -> String {
    // Approximate perceived blackbody RGB hex for starlight tinting
    let (r, g, b) = if temp_k < 3600.0 {
        (255, 168, 114)
    } else if temp_k < 4600.0 {
        let t = (temp_k - 3600.0) / 1000.0;
        (255, (168.0 + t * 52.0) as u8, (114.0 + t * 72.0) as u8)
    } else if temp_k < 5800.0 {
        let t = (temp_k - 4600.0) / 1200.0;
        (255, (220.0 + t * 25.0) as u8, (186.0 + t * 42.0) as u8)
    } else if temp_k < 7200.0 {
        let t = (temp_k - 5800.0) / 1400.0;
        ((255.0 - t * 14.0) as u8, (245.0 - t * 4.0) as u8, (228.0 + t * 27.0) as u8)
    } else {
        (206, 224, 255)
    };
    format!("#{:02x}{:02x}{:02x}", r, g, b)
}

fn compute_star_info(
    custom: Option<&CustomStarConfig>,
    planet_class: PlanetClass,
    orbital_au: f32,
    rng: &mut Rng,
) -> StarInfo {
    let (name, mass_solar, radius_solar, temp_k, spec_override) = if let Some(cs) = custom {
        let n = if cs.name.trim().is_empty() {
            "Estrela Personalizada".to_string()
        } else {
            cs.name.trim().to_string()
        };
        (
            n,
            cs.mass_solar.clamp(0.08, 3.0),
            cs.radius_solar.clamp(0.10, 3.5),
            cs.temp_k.clamp(2500.0, 12000.0),
            None,
        )
    } else if planet_class == PlanetClass::Earth {
        ("Sol".to_string(), 1.0, 1.0, 5778.0, Some("G2V"))
    } else {
        match planet_class {
            PlanetClass::Terraformed | PlanetClass::Oceanic | PlanetClass::Supercontinent => (
                "Estrela Tipo Sol".to_string(),
                rng.range_f32(0.88, 1.14),
                rng.range_f32(0.90, 1.15),
                rng.range_f32(5400.0, 6100.0),
                None,
            ),
            PlanetClass::ColdHabitable | PlanetClass::MarsTerraformed | PlanetClass::Frozen => (
                "Estrela Anã K/G".to_string(),
                rng.range_f32(0.68, 1.02),
                rng.range_f32(0.72, 1.02),
                rng.range_f32(4300.0, 5600.0),
                None,
            ),
            _ => (
                "Estrela Hospedeira".to_string(),
                rng.range_f32(0.75, 1.32),
                rng.range_f32(0.78, 1.30),
                rng.range_f32(4600.0, 6800.0),
                None,
            ),
        }
    };

    let luminosity_solar = if planet_class == PlanetClass::Earth && custom.is_none() {
        1.0
    } else {
        radius_solar.powi(2) * (temp_k / 5778.0).powi(4)
    };
    let spectral_class = if let Some(ov) = spec_override {
        ov.to_string()
    } else {
        format!("{}V", spectral_class_from_temp(temp_k))
    };
    let hz_inner_au = (luminosity_solar / 1.10).max(0.01).sqrt();
    let hz_outer_au = (luminosity_solar / 0.53).max(0.02).sqrt();
    let in_habitable_zone = orbital_au >= hz_inner_au && orbital_au <= hz_outer_au;
    let color_hex = if planet_class == PlanetClass::Earth && custom.is_none() {
        "#fff5e4".to_string()
    } else {
        blackbody_color_hex(temp_k)
    };

    StarInfo {
        name,
        spectral_class,
        mass_solar,
        radius_solar,
        temp_k,
        luminosity_solar,
        color_hex,
        hz_inner_au,
        hz_outer_au,
        in_habitable_zone,
    }
}

fn build_custom_atmosphere(cfg: &CustomAtmosphereConfig) -> (Vec<GasComponent>, f32, f32) {
    let pressure = cfg.surface_pressure_atm.clamp(0.0, 120.0);
    if pressure < 0.0005 {
        return (
            vec![GasComponent {
                symbol: "—".into(),
                name: "Vácuo (Traços)".into(),
                percentage: 100.0,
                color: "#64748b".into(),
            }],
            pressure,
            0.0,
        );
    }

    let raw = [
        ("N₂", "Nitrogênio", cfg.n2_pct.max(0.0), "#38bdf8"),
        ("O₂", "Oxigênio", cfg.o2_pct.max(0.0), "#34d399"),
        ("Ar", "Argônio", cfg.ar_pct.max(0.0), "#818cf8"),
        ("CO₂", "Dióxido de Carbono", cfg.co2_pct.max(0.0), "#f59e0b"),
        ("CH₄", "Metano", cfg.ch4_pct.max(0.0), "#22d3ee"),
        ("SO₂", "Dióxido de Enxofre", cfg.so2_pct.max(0.0), "#fb7185"),
    ];
    let total: f32 = raw.iter().map(|r| r.2).sum();
    if total <= 1e-4 {
        return (
            vec![GasComponent {
                symbol: "N₂".into(),
                name: "Nitrogênio".into(),
                percentage: 100.0,
                color: "#38bdf8".into(),
            }],
            pressure,
            compute_greenhouse_c(pressure, 0.0, 0.0, 0.0),
        );
    }

    let mut gases = Vec::new();
    let mut f_co2 = 0.0f32;
    let mut f_ch4 = 0.0f32;
    let mut f_so2 = 0.0f32;
    for (sym, name, val, color) in raw {
        if val <= 0.0001 {
            continue;
        }
        let pct = (val / total) * 100.0;
        let frac = pct / 100.0;
        if sym == "CO₂" {
            f_co2 = frac;
        } else if sym == "CH₄" {
            f_ch4 = frac;
        } else if sym == "SO₂" {
            f_so2 = frac;
        }
        gases.push(GasComponent {
            symbol: sym.into(),
            name: name.into(),
            percentage: pct,
            color: color.into(),
        });
    }
    let greenhouse = compute_greenhouse_c(pressure, f_co2, f_ch4, f_so2);
    (gases, pressure, greenhouse)
}

fn compute_greenhouse_c(pressure_atm: f32, f_co2: f32, f_ch4: f32, f_so2: f32) -> f32 {
    if pressure_atm < 0.005 {
        return 0.0;
    }
    let base = 32.0 * pressure_atm.powf(0.36);
    let co2 = 11.5 * (1.0 + 220.0 * pressure_atm * f_co2).ln();
    let ch4 = 18.0 * (1.0 + 450.0 * pressure_atm * f_ch4).ln();
    let so2 = 14.0 * (1.0 + 120.0 * pressure_atm * f_so2).ln();
    (base + co2 + ch4 + so2).clamp(0.0, 520.0)
}

fn build_atmosphere(planet_class: PlanetClass, rng: &mut Rng) -> (Vec<GasComponent>, f32, f32) {
    let (mut gases, pressure, greenhouse) = match planet_class {
        PlanetClass::Earth => {
            let gases = vec![
                GasComponent { symbol: "N₂".into(), name: "Nitrogênio".into(), percentage: 78.08, color: "#38bdf8".into() },
                GasComponent { symbol: "O₂".into(), name: "Oxigênio".into(), percentage: 20.95, color: "#34d399".into() },
                GasComponent { symbol: "Ar".into(), name: "Argônio".into(), percentage: 0.93, color: "#818cf8".into() },
                GasComponent { symbol: "CO₂".into(), name: "Dióxido de Carbono".into(), percentage: 0.04, color: "#f59e0b".into() },
            ];
            let gh = compute_greenhouse_c(1.0, 0.0004, 0.0, 0.0);
            (gases, 1.0, gh)
        }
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

fn blur_field(src: &[f32], w: usize, h: usize, radius: usize, passes: usize) -> Vec<f32> {
    let mut out = src.to_vec();
    let mut tmp = vec![0.0f32; w * h];
    for _ in 0..passes {
        // Vertical clamp blur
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
        // Horizontal wrap blur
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

/// Computes regional land fraction (`continentality`) and local shoreline shelter (`coastal_shelf`).
fn compute_land_proximity(width: u32, height: u32, elevation_m: &[f32]) -> (Vec<f32>, Vec<f32>) {
    let w = width as usize;
    let h = height as usize;
    let land: Vec<f32> = elevation_m
        .iter()
        .map(|&e| if e > 0.0 { 1.0 } else { 0.0 })
        .collect();
    let continentality = blur_field(&land, w, h, (h / 13).clamp(8, 36), 2);
    let coastal_shelf = blur_field(&land, w, h, (h / 46).clamp(3, 10), 2);
    (continentality, coastal_shelf)
}

/// Shared sea-ice formation factor (0..1).
/// Open polar oceans resist freezing thanks to thermal inertia and warm currents;
/// land-enclosed polar basins (Arctic) and sheltered bays bordering frozen continents (Ross/Weddell)
/// form coastal ice shelves and pack ice at much milder sub-zero temperatures.
#[inline]
pub fn sea_ice_factor(temp_c: f32, cont: f32, near_land: f32, grain: f32) -> f32 {
    let shelter = (cont * 0.85 + near_land * 0.65).clamp(0.0, 1.0);
    let s = ((shelter - 0.18) / 0.42).clamp(0.0, 1.0);
    let s = s * s * (3.0 - 2.0 * s);
    let warm_edge = -8.5 + s * 6.3; // -8.5°C open ocean -> -2.2°C sheltered basin/shelf
    let cold_edge = warm_edge - 5.2;
    let t = ((temp_c + grain * 1.4 - warm_edge) / (cold_edge - warm_edge)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn classify_biome(
    planet_class: PlanetClass,
    elev: f32,
    temp_c: f32,
    moisture: f32,
    volcanism: f32,
    cont: f32,
    near_land: f32,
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
            if (elev < 80.0 && volcanism > 0.64) || volcanism > 0.84 {
                BIOME_LAVA_SEA
            } else if volcanism > 0.44 || elev < -300.0 {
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
                if sea_ice_factor(temp_c, cont, near_land, 0.0) > 0.52 {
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
                if sea_ice_factor(temp_c, cont, near_land, 0.0) > 0.52 {
                    BIOME_SEA_ICE
                } else if elev > -320.0 {
                    BIOME_COASTAL_SHELF
                } else if elev > -3200.0 {
                    BIOME_OCEAN
                } else {
                    BIOME_DEEP_OCEAN
                }
            } else if temp_c < -9.0 {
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

/// Computes 2D planetary wind vectors `(u, v)` from 3-cell Coriolis circulation
/// (Hadley trade winds, Ferrel westerlies, Polar easterlies), Rossby meanders, and ridge deflection.
fn compute_wind_field(
    width: u32,
    height: u32,
    elevation_m: &[f32],
    rotation_period_hours: f32,
    seed: u64,
) -> (Vec<f32>, Vec<f32>) {
    let w = width as usize;
    let h = height as usize;
    let rot_scale = (24.0 / rotation_period_hours.clamp(6.0, 120.0)).powf(0.18).clamp(0.75, 1.30);
    let rossby_seed = seed ^ 0x8a1f_33cc_5b7e_9911;
    let (lon_cos, lon_sin) = precompute_lon_sincos(w);

    let rows: Vec<(Vec<f32>, Vec<f32>)> = (0..h)
        .into_par_iter()
        .map(|y| {
            let v_n = (y as f32 + 0.5) / (h as f32);
            let lat = 90.0 - v_n * 180.0;
            let lat_rad = lat.to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();
            let abs_lat = lat.abs();
            let hemi = if lat >= 0.0 { 1.0f32 } else { -1.0f32 };
            let eff_lat = (abs_lat * rot_scale).min(90.0);

            // Base zonal (u: +east, -west) and meridional (v: +north, -south) 3-cell winds
            let (base_u, base_v) = if eff_lat < 30.0 {
                // Hadley cell: trade winds E->W converging toward Equator
                let s = (eff_lat / 30.0) * std::f32::consts::PI;
                let strength = (0.35 + 0.65 * s.sin()).clamp(0.25, 1.0);
                (-0.88 * strength, -0.34 * hemi * strength)
            } else if eff_lat < 60.0 {
                // Ferrel cell: westerlies W->E flowing poleward
                let s = ((eff_lat - 30.0) / 30.0) * std::f32::consts::PI;
                let strength = (0.32 + 0.68 * s.sin()).clamp(0.25, 1.0);
                (0.95 * strength, 0.24 * hemi * strength)
            } else {
                // Polar cell: polar easterlies E->W equatorward
                let s = ((eff_lat - 60.0) / 30.0) * std::f32::consts::PI;
                let strength = (0.28 + 0.58 * s.sin()).clamp(0.2, 0.9);
                (-0.68 * strength, -0.22 * hemi * strength)
            };

            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            let mut ru = Vec::with_capacity(w);
            let mut rv = Vec::with_capacity(w);

            for x in 0..w {
                let p = [lat_cos * lon_cos[x], lat_sin, lat_cos * lon_sin[x]];
                let rossby = fbm3(p, rossby_seed, 2, 3.2, 2.0, 0.5);
                let xm = (x + w - 1) % w;
                let xp = (x + 1) % w;

                // Subtle topographic steering away from steep mountain walls
                let de_dx = (elevation_m[y * w + xp].max(0.0) - elevation_m[y * w + xm].max(0.0)) / 3600.0;
                let de_dy = (elevation_m[ym * w + x].max(0.0) - elevation_m[yp * w + x].max(0.0)) / 3600.0;

                let wu = (base_u + rossby * 0.26 - de_dx * 0.24).clamp(-1.4, 1.4);
                let wv = (base_v + rossby * 0.22 - de_dy * 0.24).clamp(-1.1, 1.1);
                ru.push(wu);
                rv.push(wv);
            }
            (ru, rv)
        })
        .collect();

    let mut wind_u = Vec::with_capacity(w * h);
    let mut wind_v = Vec::with_capacity(w * h);
    for (ru, rv) in rows {
        wind_u.extend(ru);
        wind_v.extend(rv);
    }
    (wind_u, wind_v)
}

#[inline]
fn sample_bilinear_wrap(field: &[f32], w: usize, h: usize, fx: f32, fy: f32) -> f32 {
    let x0 = fx.floor() as isize;
    let y0 = fy.floor() as isize;
    let tx = fx - x0 as f32;
    let ty = fy - y0 as f32;
    let ix0 = x0.rem_euclid(w as isize) as usize;
    let ix1 = (x0 + 1).rem_euclid(w as isize) as usize;
    let iy0 = y0.clamp(0, (h - 1) as isize) as usize;
    let iy1 = (y0 + 1).clamp(0, (h - 1) as isize) as usize;
    let a = field[iy0 * w + ix0] + (field[iy0 * w + ix1] - field[iy0 * w + ix0]) * tx;
    let b = field[iy1 * w + ix0] + (field[iy1 * w + ix1] - field[iy1 * w + ix0]) * tx;
    a + (b - a) * ty
}

/// 2D semi-Lagrangian moisture advection along `(wind_u, wind_v)` with orographic lift (barlavento)
/// and sharp leeward rain shadows (sotavento). Returns `(moisture, orographic_effect)`.
#[allow(clippy::too_many_arguments)]
fn simulate_moisture(
    width: u32,
    height: u32,
    elevation_m: &[f32],
    temperature_c: &[f32],
    wind_u: &[f32],
    wind_v: &[f32],
    planet_class: PlanetClass,
    moisture_mult: f32,
    seed: u64,
) -> (Vec<f32>, Vec<f32>) {
    let w = width as usize;
    let h = height as usize;
    if !planet_class.has_liquid_water() {
        return (vec![0.02; w * h], vec![0.0; w * h]);
    }

    let base_scale = match planet_class {
        PlanetClass::Oceanic => 1.25,
        PlanetClass::Arid => 0.44,
        PlanetClass::Frozen => 0.56,
        PlanetClass::MarsTerraformed => 0.88,
        _ => 1.0,
    } * moisture_mult.clamp(0.25, 2.0);

    let noise_seed = seed ^ 0x6789_abcd_ef01_2345;
    let step_cells = (w as f32 / 256.0).clamp(1.2, 4.0);

    // Initialize vapor over oceans proportional to evaporation, drier over land
    let mut vapor: Vec<f32> = (0..(w * h))
        .map(|i| {
            if elevation_m[i] < 0.0 {
                ((temperature_c[i] + 12.0) / 42.0).clamp(0.22, 1.0)
            } else {
                0.35
            }
        })
        .collect();
    let mut next_vapor = vec![0.0f32; w * h];
    let mut oro_effect = vec![0.0f32; w * h];
    let mut precip_acc = vec![0.0f32; w * h];

    // Iterative 2D upwind advection along actual 2D wind field
    let passes = 20;
    for pass in 0..passes {
        let is_last = pass == passes - 1;
        let out_rows: Vec<(Vec<f32>, Vec<f32>, Vec<f32>)> = (0..h)
            .into_par_iter()
            .map(|y| {
                let mut nv_row = vec![0.0f32; w];
                let mut oe_row = vec![0.0f32; w];
                let mut pr_row = vec![0.0f32; w];
                let row_off = y * w;
                for x in 0..w {
                    let idx = row_off + x;
                    let elev = elevation_m[idx];
                    let temp = temperature_c[idx];
                    let wu = wind_u[idx];
                    let wv = wind_v[idx];

                    let up_x = x as f32 - wu * step_cells;
                    let up_y = (y as f32 + wv * step_cells).clamp(0.0, (h - 1) as f32);

                    let up_v = sample_bilinear_wrap(&vapor, w, h, up_x, up_y);
                    let up_e = sample_bilinear_wrap(elevation_m, w, h, up_x, up_y).max(0.0);

                    if elev < 0.0 {
                        let evap = ((temp + 12.0) / 40.0).clamp(0.20, 1.15);
                        nv_row[x] = (up_v + 0.24 * evap).clamp(0.18, 1.0);
                        oe_row[x] = 0.0;
                        pr_row[x] = 0.0;
                    } else {
                        let climb = elev - up_e;
                        if climb > 45.0 {
                            // Windward / Barlavento: forced lift dumps heavy orographic rain & drains vapor
                            let lift = ((climb - 45.0) / 760.0).clamp(0.0, 1.0);
                            let oro_drop = (lift * 0.62 * up_v).min(up_v * 0.80);
                            nv_row[x] = (up_v - oro_drop - 0.025).clamp(0.04, 1.0);
                            if is_last {
                                oe_row[x] = (lift * up_v * 1.45).clamp(0.0, 1.0);
                                pr_row[x] = oro_drop * 1.55;
                            }
                        } else if climb < -45.0 {
                            // Leeward / Sotavento: dry descending air creates crisp rain shadow
                            let drop = ((-climb - 45.0) / 900.0).clamp(0.0, 1.0);
                            nv_row[x] = (up_v * (1.0 - 0.22 * drop) - 0.015).clamp(0.04, 1.0);
                            if is_last {
                                oe_row[x] = (-drop * (0.45 + 0.55 * (1.0 - up_v))).clamp(-1.0, 0.0);
                                pr_row[x] = -drop * 0.22;
                            }
                        } else {
                            // Flat terrain: gradual rainout inland
                            let rainout = 0.022 * up_v;
                            nv_row[x] = (up_v - rainout).clamp(0.04, 1.0);
                            if is_last {
                                // Carry subtle rain-shadow indicator when air arrived parched over high land
                                oe_row[x] = if up_e > 1000.0 && up_v < 0.28 {
                                    -((0.28 - up_v) / 0.28).clamp(0.0, 0.75)
                                } else {
                                    0.0
                                };
                                pr_row[x] = rainout * 1.1;
                            }
                        }
                    }
                }
                (nv_row, oe_row, pr_row)
            })
            .collect();

        for (y, (nr, oer, prr)) in out_rows.into_iter().enumerate() {
            let off = y * w;
            next_vapor[off..off + w].copy_from_slice(&nr);
            if is_last {
                oro_effect[off..off + w].copy_from_slice(&oer);
                precip_acc[off..off + w].copy_from_slice(&prr);
            }
        }
        std::mem::swap(&mut vapor, &mut next_vapor);
    }

    // Combine advected vapor, ITCZ/subtropical/mid-lat rain belts, and orographic rain/shadow
    let (lon_cos, lon_sin) = precompute_lon_sincos(w);
    let mut out = vec![0.0f32; w * h];
    out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let v_n = (y as f32 + 0.5) / (h as f32);
        let lat = 90.0 - v_n * 180.0;
        let lat_rad = lat.to_radians();
        let lat_cos = lat_rad.cos();
        let lat_sin = lat_rad.sin();
        let abs_lat = lat.abs();
        let itcz = (-(abs_lat / 14.0).powi(2)).exp() * 0.36;
        let sub_dry = (-((abs_lat - 26.0) / 11.0).powi(2)).exp() * 0.34;
        let mid_wet = (-((abs_lat - 52.0) / 14.0).powi(2)).exp() * 0.22;
        let lat_belt = (0.44 + itcz - sub_dry + mid_wet).clamp(0.10, 1.0);
        let off = y * w;
        for x in 0..w {
            let idx = off + x;
            let p = [lat_cos * lon_cos[x], lat_sin, lat_cos * lon_sin[x]];
            let weather_n = fbm3(p, noise_seed, 3, 4.0, 2.0, 0.5) * 0.14;
            let val = (vapor[idx] * 0.68 + lat_belt * 0.32 + precip_acc[idx] + weather_n) * base_scale;
            row[x] = val.clamp(0.0, 1.0);
        }
    });

    // Light 1-pass blur preserves crisp mountain rain shadows while removing pixel stepping
    let radius = (h / 90).clamp(1, 3);
    let out = blur_field(&out, w, h, radius, 1);
    let oro_effect = blur_field(&oro_effect, w, h, radius, 1);

    (out, oro_effect)
}

fn sample_wind_vectors(
    width: u32,
    height: u32,
    wind_u: &[f32],
    wind_v: &[f32],
    moisture: &[f32],
) -> Vec<WindVector> {
    let w = width as usize;
    let h = height as usize;
    let cols = 36usize;
    let rows = 18usize;
    let mut out = Vec::with_capacity(cols * rows);
    for r in 0..rows {
        let lat = 78.0 - (r as f32 / (rows - 1) as f32) * 156.0;
        let v_n = ((90.0 - lat) / 180.0).clamp(0.0, 0.9999);
        let iy = ((v_n * h as f32) as usize).min(h - 1);
        for c in 0..cols {
            let lon = -175.0 + (c as f32 / cols as f32) * 360.0;
            let u_n = (((lon + 180.0) / 360.0).rem_euclid(1.0)).clamp(0.0, 0.9999);
            let ix = ((u_n * w as f32) as usize).min(w - 1);
            let idx = iy * w + ix;
            out.push(WindVector {
                lat,
                lon,
                u: wind_u[idx],
                v: wind_v[idx],
                moisture: moisture[idx],
            });
        }
    }
    out
}

#[inline]
fn smoothstep_local(edge0: f32, edge1: f32, x: f32) -> f32 {
    let diff = edge1 - edge0;
    if diff.abs() < 1e-6 {
        return if x >= edge1 { 1.0 } else { 0.0 };
    }
    let t = ((x - edge0) / diff).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Rasterizes river segments onto the base grid using a true linear SDF centered at 0.56
/// so WebGL2 bilinear filtering reconstructs continuous, crisp rivers even on 45° diagonals.
fn rasterize_river_segments_onto_grid(
    segments: &[RiverSegment],
    w: usize,
    h: usize,
    elevation_m: &[f32],
) -> Vec<f32> {
    let mut flow = vec![0.0f32; w * h];
    let wf = w as f32;
    let hf = h as f32;

    for seg in segments {
        let x0 = seg.u0 * wf;
        let y0 = seg.v0 * hf;
        let x1 = seg.u1 * wf;
        let y1 = seg.v1 * hf;
        let half_w = (seg.half_width_u * wf).max(0.32);

        let mid_v = ((seg.v0 + seg.v1) * 0.5).clamp(0.0, 1.0);
        let lat_rad = (90.0 - mid_v * 180.0).to_radians();
        let lon_scale = lat_rad.cos().abs().max(0.22);

        let sx = (x1 - x0) * lon_scale;
        let sy = y1 - y0;
        let seg_len2 = sx * sx + sy * sy;

        let pad_y = half_w + 2.0;
        let pad_x = (half_w + 2.0) / lon_scale;
        let y_min = (y0.min(y1) - pad_y).floor().max(0.0) as isize;
        let y_max = (y0.max(y1) + pad_y).ceil().min(hf - 1.0) as isize;
        let x_min = (x0.min(x1) - pad_x).floor() as isize;
        let x_max = (x0.max(x1) + pad_x).ceil() as isize;

        let eff_hw = half_w * seg.intensity - (1.0 - seg.intensity) * 0.28;
        let rip_outer = half_w + 1.55;
        let rip_inner = half_w + 0.30;

        for yi in y_min..=y_max {
            let py = yi as f32 + 0.5;
            let row_off = (yi as usize) * w;
            for xi in x_min..=x_max {
                let wx = xi.rem_euclid(w as isize) as usize;
                let idx = row_off + wx;
                if elevation_m[idx] <= 0.0 {
                    continue;
                }
                let px = xi as f32 + 0.5;
                let rx = (px - x0) * lon_scale;
                let ry = py - y0;
                let t = if seg_len2 > 1e-6 {
                    ((rx * sx + ry * sy) / seg_len2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let dx = rx - sx * t;
                let dy = ry - sy * t;
                let dist = (dx * dx + dy * dy).sqrt();
                if dist > rip_outer {
                    continue;
                }
                let sdf = (0.56 + (eff_hw - dist) * 0.34).clamp(0.0, 1.0);
                let rip = smoothstep_local(rip_outer, rip_inner, dist)
                    * (0.30 + 0.14 * seg.intensity);
                let v = sdf.max(rip);
                if v > flow[idx] {
                    flow[idx] = v;
                }
            }
        }
    }

    flow
}

/// Generates realistic dendritic river networks:
///   0. Subtle hydrological micro-topography on plains so rivers never run dead-straight
///   A. Priority-flood with organic 3D-noise tie-breaking in basins
///   B. Convergent D8 geodesic steepest-descent tree (zero cycles, crisp tributaries)
///   C. Polyline extraction, organic non-periodic 3D-noise lateral bends, Laplacian smoothing, taper
///   D. True linear SDF rasterization centered at 0.56 plus subtle background valley moisture
fn simulate_rivers(
    seed: u64,
    width: u32,
    height: u32,
    elevation_m: &[f32],
    moisture: &[f32],
    planet_class: PlanetClass,
) -> (Vec<f32>, Vec<RiverSegment>) {
    use std::cmp::Ordering;
    use std::collections::BinaryHeap;

    #[derive(Copy, Clone)]
    struct FloodNode {
        elev: f32,
        idx: usize,
    }
    impl PartialEq for FloodNode {
        fn eq(&self, other: &Self) -> bool {
            self.elev == other.elev
        }
    }
    impl Eq for FloodNode {}
    impl PartialOrd for FloodNode {
        fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
            Some(self.cmp(other))
        }
    }
    impl Ord for FloodNode {
        fn cmp(&self, other: &Self) -> Ordering {
            other
                .elev
                .partial_cmp(&self.elev)
                .unwrap_or(Ordering::Equal)
        }
    }

    let w = width as usize;
    let h = height as usize;
    let total = w * h;
    if !planet_class.has_liquid_water() || planet_class == PlanetClass::Frozen {
        return (vec![0.0f32; total], Vec::new());
    }

    let mut lon_scales = vec![1.0f32; h];
    let mut lats = vec![0.0f32; h];
    for y in 0..h {
        let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
        lats[y] = lat;
        lon_scales[y] = lat.to_radians().cos().abs().max(0.22);
    }

    // Step 0: Pre-routing hydrological micro-topography (parallelized across all CPU cores)
    let hydro_seed = seed ^ 0x6b2f_94a1;
    let (lon_cos, lon_sin) = precompute_lon_sincos(w);
    let mut hydro_elev = vec![0.0f32; total];
    hydro_elev.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let lat_rad = lats[y].to_radians();
        let lat_cos = lat_rad.cos();
        let lat_sin = lat_rad.sin();
        let row_off = y * w;
        for x in 0..w {
            let e = elevation_m[row_off + x];
            if e <= 0.0 {
                row[x] = e;
            } else {
                let p = [lat_cos * lon_cos[x], lat_sin, lat_cos * lon_sin[x]];
                let plain_f = (1.0 - (e / 1200.0).clamp(0.0, 1.0)).powf(1.15);
                let hydro_n = fbm3(p, hydro_seed, 3, 14.0, 2.1, 0.5) * 110.0
                    + fbm3(p, hydro_seed ^ 0x55aa, 2, 32.0, 2.0, 0.5) * 42.0;
                row[x] = (e + hydro_n * plain_f).max(0.5);
            }
        }
    });

    // Step A: Priority-flood with organic tie-breaking on depressed flats
    let tie_seed = seed ^ 0x9182_7364;
    let mut filled = vec![f32::INFINITY; total];
    let mut visited = vec![false; total];
    let mut heap = BinaryHeap::new();
    let mut seeded = 0usize;

    for i in 0..total {
        if hydro_elev[i] <= 0.0 {
            filled[i] = hydro_elev[i];
            visited[i] = true;
            heap.push(FloodNode {
                elev: hydro_elev[i],
                idx: i,
            });
            seeded += 1;
        }
    }
    if seeded == 0 {
        let mut min_i = 0usize;
        let mut min_e = f32::INFINITY;
        for (i, &e) in hydro_elev.iter().enumerate() {
            if e < min_e {
                min_e = e;
                min_i = i;
            }
        }
        filled[min_i] = min_e;
        visited[min_i] = true;
        heap.push(FloodNode {
            elev: min_e,
            idx: min_i,
        });
    }

    while let Some(FloodNode { elev: cur_e, idx }) = heap.pop() {
        let x = idx % w;
        let y = idx / w;
        let lon_scale = lon_scales[y];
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
                if visited[nidx] {
                    continue;
                }
                visited[nidx] = true;
                let raw_ne = hydro_elev[nidx];
                let ne = if raw_ne <= cur_e + 0.5 {
                    let step_len =
                        ((dx as f32 * lon_scale).powi(2) + (dy as f32).powi(2)).sqrt().max(0.25);
                    let lon = ((nx as f32 + 0.5) / w as f32) * 360.0 - 180.0;
                    let p = lat_lon_to_vec3(lats[ny as usize], lon);
                    let n_tie = 0.5 + 0.5 * fbm3(p, tie_seed, 2, 28.0, 2.0, 0.5);
                    cur_e + (0.04 + 0.45 * n_tie) * step_len
                } else {
                    raw_ne
                };
                filled[nidx] = ne;
                heap.push(FloodNode { elev: ne, idx: nidx });
            }
        }
    }

    // Step B: Convergent D8 geodesic steepest-descent tree (crisp dendritic tributaries)
    let mut land: Vec<(usize, f32)> = elevation_m
        .iter()
        .enumerate()
        .filter_map(|(i, &e)| if e > 0.0 { Some((i, filled[i])) } else { None })
        .collect();
    land.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));

    let mut acc = vec![0.0f32; total];
    let mut downstream = vec![usize::MAX; total];
    for &(idx, _) in &land {
        let y = idx / w;
        acc[idx] = (moisture[idx] - 0.14).max(0.0).powf(1.25) * lon_scales[y];
    }

    let steer_seed = seed ^ 0x41a3_7721;
    for &(idx, elev_f) in &land {
        let x = idx % w;
        let y = idx / w;
        let lon_scale = lon_scales[y];

        let mut cand_idx = [0usize; 8];
        let mut cand_slope = [0.0f32; 8];
        let mut cand_dx = [0.0f32; 8];
        let mut cand_dy = [0.0f32; 8];
        let mut n_count = 0usize;
        let mut max_slope = 0.0f32;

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
                let nf = filled[nidx];
                if nf < elev_f {
                    let step_len =
                        ((dx as f32 * lon_scale).powi(2) + (dy as f32).powi(2)).sqrt().max(0.22);
                    let slope = (elev_f - nf) / step_len;
                    let inv = 1.0 / ((dx * dx + dy * dy) as f32).sqrt();
                    cand_idx[n_count] = nidx;
                    cand_slope[n_count] = slope;
                    cand_dx[n_count] = dx as f32 * inv;
                    cand_dy[n_count] = dy as f32 * inv;
                    if slope > max_slope {
                        max_slope = slope;
                    }
                    n_count += 1;
                }
            }
        }

        if n_count == 0 {
            continue;
        }

        let (bias_x, bias_y) = if max_slope < 30.0 {
            let lon = ((x as f32 + 0.5) / w as f32) * 360.0 - 180.0;
            let p = lat_lon_to_vec3(lats[y], lon);
            let ang = fbm3(p, steer_seed, 2, 14.0, 2.0, 0.5) * std::f32::consts::PI;
            (ang.cos(), ang.sin())
        } else {
            (0.0, 0.0)
        };

        let mut best_idx = cand_idx[0];
        let mut best_score = -1.0f32;
        for i in 0..n_count {
            let steer = if max_slope < 30.0 {
                (1.0 + 0.24 * (cand_dx[i] * bias_x + cand_dy[i] * bias_y)).clamp(0.62, 1.38)
            } else {
                1.0
            };
            let score = cand_slope[i] * steer;
            if score > best_score {
                best_score = score;
                best_idx = cand_idx[i];
            }
        }

        downstream[idx] = best_idx;
        if elevation_m[best_idx] > 0.0 {
            acc[best_idx] += acc[idx];
        }
    }

    // Step C: Extract terrain-hugging river polylines, light Laplacian smoothing, headwater taper
    let max_acc = acc
        .iter()
        .enumerate()
        .filter(|(i, _)| elevation_m[*i] > 0.0)
        .map(|(_, &v)| v)
        .fold(0.0f32, f32::max);
    if max_acc <= 1e-4 {
        return (vec![0.0f32; total], Vec::new());
    }
    let log_max = (1.0 + max_acc).ln().max(1e-4);
    let res_scale = (w as f32 / 1024.0).powi(2).max(0.06);
    let river_thresh = (max_acc * 0.0035).max(8.0 * res_scale);
    let log_thresh = (1.0 + river_thresh).ln();
    let log_span = (log_max - log_thresh).max(1e-4);

    let mut is_river = vec![false; total];
    let mut in_deg = vec![0u16; total];
    for i in 0..total {
        if elevation_m[i] > 0.0 && acc[i] >= river_thresh {
            is_river[i] = true;
        }
    }
    for i in 0..total {
        if is_river[i] {
            let ds = downstream[i];
            if ds < total && is_river[ds] {
                in_deg[ds] = in_deg[ds].saturating_add(1);
            }
        }
    }

    let wf = w as f32;
    let hf = h as f32;
    let mut segments: Vec<RiverSegment> = Vec::new();
    let max_steps = w * 2;

    for start in 0..total {
        if !is_river[start] || (in_deg[start] != 0 && in_deg[start] < 2) {
            continue;
        }
        let first_ds = downstream[start];
        if first_ds == usize::MAX {
            continue;
        }
        let is_headwater = in_deg[start] == 0;

        // Unwrapped (x, y, flow_norm, elev) chain keeping every terrain vertex
        let mut pts: Vec<[f32; 4]> = Vec::with_capacity(32);
        let sx0 = (start % w) as f32 + 0.5;
        let sy0 = (start / w) as f32 + 0.5;
        let fn0 = (((1.0 + acc[start]).ln() - log_thresh) / log_span).clamp(0.0, 1.0);
        pts.push([sx0, sy0, fn0, elevation_m[start]]);

        let mut ux = sx0;
        let mut prev_x = sx0;
        let mut cur = first_ds;
        let mut steps = 0usize;
        while cur < total && steps < max_steps {
            steps += 1;
            let cx = (cur % w) as f32 + 0.5;
            let cy = (cur / w) as f32 + 0.5;
            let mut dx = cx - prev_x;
            if dx > wf * 0.5 {
                dx -= wf;
            } else if dx < -wf * 0.5 {
                dx += wf;
            }
            ux += dx;
            prev_x = cx;
            let fn_c = (((1.0 + acc[cur]).ln() - log_thresh) / log_span).clamp(0.0, 1.0);
            let ce = elevation_m[cur];
            pts.push([ux, cy, fn_c, ce]);

            if ce <= 0.0 || in_deg[cur] >= 2 {
                break;
            }
            let next = downstream[cur];
            if next == usize::MAX {
                break;
            }
            cur = next;
        }

        if pts.len() < 2 || (is_headwater && pts.len() < 3) {
            continue;
        }

        let mut work = pts;

        // Organic non-periodic 3D-noise lateral bends (endpoints pinned for exact confluences & coasts)
        if work.len() >= 3 {
            let bend_seed = seed ^ 0x2d71_88c3;
            let orig = work.clone();
            let mut dist_along = vec![0.0f32; orig.len()];
            for i in 1..orig.len() {
                let ddx = orig[i][0] - orig[i - 1][0];
                let ddy = orig[i][1] - orig[i - 1][1];
                dist_along[i] = dist_along[i - 1] + (ddx * ddx + ddy * ddy).sqrt();
            }
            let total_len = *dist_along.last().unwrap_or(&0.0);
            for i in 1..work.len() - 1 {
                let i0 = i.saturating_sub(3);
                let i1 = (i + 3).min(orig.len() - 1);
                let tx = orig[i1][0] - orig[i0][0];
                let ty = orig[i1][1] - orig[i0][1];
                let tlen = (tx * tx + ty * ty).sqrt();
                if tlen < 1e-4 {
                    continue;
                }
                let nx = -ty / tlen;
                let ny = tx / tlen;
                let py_idx = (orig[i][1] as usize).min(h - 1);
                let l_scale = lon_scales[py_idx];
                let lat = 90.0 - (orig[i][1] / hf) * 180.0;
                let lon = (orig[i][0] / wf).rem_euclid(1.0) * 360.0 - 180.0;
                let p = lat_lon_to_vec3(lat, lon);
                let bend = fbm3(p, bend_seed, 2, 26.0, 2.0, 0.5) * 0.72
                    + fbm3(p, bend_seed ^ 0x3c91, 2, 62.0, 2.0, 0.5) * 0.35;
                let end_taper = smoothstep_local(0.0, 3.5, dist_along[i])
                    * smoothstep_local(0.0, 3.5, total_len - dist_along[i]);
                let lowland = (1.0 - (orig[i][3] / 1400.0).clamp(0.0, 1.0)).clamp(0.0, 1.0);
                let amp = (0.75 + lowland * 2.1) * end_taper;
                let offset = bend * amp;

                let is_land_at = |cand_x: f32, cand_y: f32| -> bool {
                    let gx = (cand_x.floor() as isize).rem_euclid(w as isize) as usize;
                    let gy = (cand_y.floor() as isize).clamp(0, h as isize - 1) as usize;
                    elevation_m[gy * w + gx] > 0.0
                };
                let cx = orig[i][0] + (nx * offset) / l_scale.max(0.35);
                let cy = (orig[i][1] + ny * offset).clamp(0.5, hf - 0.5);
                if is_land_at(cx, cy) {
                    work[i][0] = cx;
                    work[i][1] = cy;
                } else {
                    let hx = orig[i][0] + (nx * offset * 0.5) / l_scale.max(0.35);
                    let hy = (orig[i][1] + ny * offset * 0.5).clamp(0.5, hf - 0.5);
                    if is_land_at(hx, hy) {
                        work[i][0] = hx;
                        work[i][1] = hy;
                    }
                }
            }
        }

        // 2 passes of light Laplacian smoothing (endpoints stay pinned)
        for _ in 0..2 {
            if work.len() < 3 {
                break;
            }
            let mut next = work.clone();
            for i in 1..work.len() - 1 {
                let prev = work[i - 1];
                let curr = work[i];
                let nxt = work[i + 1];
                next[i] = [
                    prev[0] * 0.22 + curr[0] * 0.56 + nxt[0] * 0.22,
                    (prev[1] * 0.22 + curr[1] * 0.56 + nxt[1] * 0.22).clamp(0.5, hf - 0.5),
                    prev[2] * 0.22 + curr[2] * 0.56 + nxt[2] * 0.22,
                    prev[3] * 0.22 + curr[3] * 0.56 + nxt[3] * 0.22,
                ];
            }
            work = next;
        }

        // Emit diagonal-safe slender RiverSegments with smooth headwater fade-in
        let mut dist_from_source = 0.0f32;
        for pair in work.windows(2) {
            let a = pair[0];
            let b = pair[1];
            let seg_len = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
            let seg_mid_dist = dist_from_source + seg_len * 0.5;
            dist_from_source += seg_len;
            let taper = if is_headwater {
                smoothstep_local(0.0, 4.0, seg_mid_dist)
            } else {
                1.0
            };

            let u0_raw = a[0] / wf;
            let du = (b[0] - a[0]) / wf;
            let u0 = u0_raw.rem_euclid(1.0);
            let u1 = u0 + du;
            let v0 = (a[1] / hf).clamp(0.0, 1.0);
            let v1 = (b[1] / hf).clamp(0.0, 1.0);
            let fn_avg = ((a[2] + b[2]) * 0.5).clamp(0.0, 1.0);
            let half_w_px = 0.38 + fn_avg.powf(1.45) * 0.48;
            let half_width_u = half_w_px / wf;
            let intensity = taper.clamp(0.0, 1.0);
            if intensity < 0.05 {
                continue;
            }
            segments.push(RiverSegment {
                u0,
                v0,
                u1,
                v1,
                half_width_u,
                intensity,
            });
        }
    }

    // Step D: Linear SDF rasterization onto base planet grid + subtle valley moisture
    let mut flow = rasterize_river_segments_onto_grid(&segments, w, h, elevation_m);
    for i in 0..total {
        if elevation_m[i] > 0.0 {
            let base_drain = ((1.0 + acc[i]).ln() / log_max).clamp(0.0, 1.0);
            let valley_moist = smoothstep_local(0.28, 0.72, base_drain) * 0.42;
            if valley_moist > flow[i] {
                flow[i] = valley_moist;
            }
        }
    }
    (flow, segments)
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
    custom_physics: Option<&CustomPhysicsConfig>,
    custom_atmosphere: Option<&CustomAtmosphereConfig>,
    custom_star: Option<&CustomStarConfig>,
) -> ClimateOutput {
    let mut rng = Rng::from_seed(seed ^ 0x611a_7e00_c11f_0002);

    // Physical planetary parameters (Universe Sandbox style)
    let (base_radius_e, base_density, base_orbit_au, base_tilt, base_albedo) =
        match planet_class {
            PlanetClass::Earth => (1.0, 5.514, 1.0, 23.44, 0.30),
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

    let (radius_earth, density_g_cm3, orbital_distance_au, axial_tilt_deg, albedo, rotation_period_hours) =
        if let Some(cp) = custom_physics {
            (
                cp.radius_earth.clamp(0.25, 2.8),
                cp.density_g_cm3.clamp(2.0, 9.5),
                cp.orbital_distance_au.clamp(0.15, 6.0),
                cp.axial_tilt_deg.clamp(0.0, 65.0),
                cp.albedo.clamp(0.05, 0.85),
                cp.rotation_period_hours.clamp(4.0, 240.0),
            )
        } else if planet_class == PlanetClass::Earth {
            (base_radius_e, base_density, base_orbit_au, base_tilt, base_albedo, 23.934)
        } else {
            (
                base_radius_e,
                base_density,
                base_orbit_au,
                base_tilt,
                base_albedo,
                rng.range_f32(14.5, 42.0),
            )
        };

    let star = compute_star_info(custom_star, planet_class, orbital_distance_au, &mut rng);

    let density_earth = density_g_cm3 / 5.514;
    let mass_earth = density_earth * radius_earth.powi(3);
    let radius_km = radius_earth * 6371.0;
    let gravity_g = mass_earth / radius_earth.powi(2);
    let gravity_m_s2 = gravity_g * 9.80665;
    let escape_velocity_km_s = 11.186 * (mass_earth / radius_earth).sqrt();
    // Kepler's 3rd Law: P = sqrt(a^3 / M_star) in years
    let orbital_period_days = 365.256 * (orbital_distance_au.powi(3) / star.mass_solar.max(0.05)).sqrt();

    let (atmosphere, surface_pressure_atm, greenhouse_warming_c) =
        if let Some(ca) = custom_atmosphere {
            build_custom_atmosphere(ca)
        } else {
            build_atmosphere(planet_class, &mut rng)
        };

    let uses_physical_energy_balance = planet_class == PlanetClass::Earth
        || custom_physics.is_some()
        || custom_atmosphere.is_some()
        || custom_star.is_some();

    let eq_temp_c = if uses_physical_energy_balance {
        let t_eq_k = 255.0
            * (star.luminosity_solar / orbital_distance_au.max(0.05).powi(2)).powf(0.25)
            * ((1.0 - albedo).max(0.05) / 0.70).powf(0.25);
        (t_eq_k - 273.15) + greenhouse_warming_c + temp_offset_c
    } else {
        let base_eq = match planet_class {
            PlanetClass::Earth | PlanetClass::Terraformed => rng.range_f32(12.5, 17.5),
            PlanetClass::Oceanic => rng.range_f32(14.0, 19.5),
            PlanetClass::Supercontinent => rng.range_f32(12.0, 18.0),
            PlanetClass::ColdHabitable => rng.range_f32(-1.5, 5.5),
            PlanetClass::MarsTerraformed => rng.range_f32(6.5, 13.5),
            PlanetClass::Arid => rng.range_f32(22.0, 34.0),
            PlanetClass::Volcanic => rng.range_f32(190.0, 360.0),
            PlanetClass::Frozen => rng.range_f32(-82.0, -34.0),
            PlanetClass::Barren => rng.range_f32(-48.0, 28.0),
            PlanetClass::Toxic => rng.range_f32(240.0, 420.0),
        };
        base_eq + temp_offset_c
    };

    let has_effective_atmos = surface_pressure_atm >= 0.005 && planet_class.has_atmosphere();

    // Equator-to-pole contrast moderated by thick atmosphere and axial tilt
    let lat_span = if !has_effective_atmos {
        110.0
    } else {
        match planet_class {
            PlanetClass::Toxic => 16.0,
            PlanetClass::Volcanic => 42.0,
            PlanetClass::Barren => 115.0,
            PlanetClass::Frozen => 44.0,
            PlanetClass::Oceanic => 42.0,
            _ => (52.0 - (axial_tilt_deg - 23.0) * 0.35).clamp(32.0, 62.0),
        }
    };

    let temp_noise_seed = seed ^ 0x3344_5566_7788_1122;
    let cloud_seed = seed ^ 0xaaaa_5555_1234_9876;

    // Land-proximity fields for realistic polar maritime moderation and Antarctic-style glaciation
    let (continentality, coastal_shelf) = compute_land_proximity(width, height, elevation_m);
    let apply_polar_maritime = has_effective_atmos
        && planet_class.has_liquid_water()
        && !matches!(
            planet_class,
            PlanetClass::Frozen | PlanetClass::Volcanic | PlanetClass::Toxic
        );

    // Temperature field
    let (lon_cos, lon_sin) = precompute_lon_sincos(width as usize);
    let temp_rows: Vec<Vec<f32>> = (0..height)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (height as f32);
            let lat = 90.0 - v * 180.0;
            let abs_lat = lat.abs();
            let lat_rad = lat.to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();
            // cos^1.22 curve yields warm tropics, temperate mid-lats, icy poles.
            // Spherical area-weighted mean of cos^1.22(lat) is ~0.735.
            let insolation = lat_cos.max(0.0).powf(1.22);
            let base_lat_temp = eq_temp_c + (insolation - 0.735) * lat_span;
            let polar_w = ((abs_lat - 42.0) / 36.0).clamp(0.0, 1.0);
            let high_polar_w = ((abs_lat - 56.0) / 26.0).clamp(0.0, 1.0);

            let mut row = Vec::with_capacity(width as usize);
            let row_offset = (y as usize) * (width as usize);
            for x in 0..width {
                let xi = x as usize;
                let p = [lat_cos * lon_cos[xi], lat_sin, lat_cos * lon_sin[xi]];
                let idx = row_offset + xi;
                let elev = elevation_m[idx];
                let volc = volcanism[idx];
                let cont = continentality[idx];
                let near = coastal_shelf[idx];

                // Altitude lapse rate (~6.5 °C per km on terrestrial worlds, weaker on airless)
                let lapse = if has_effective_atmos { 6.5 } else { 1.5 };
                let alt_cool = (elev.max(0.0) / 1000.0) * lapse;

                // Ocean current / continental weather anomaly
                let anomaly = fbm3(p, temp_noise_seed, 3, 2.8, 2.0, 0.5)
                    * if elev < 0.0 { 5.5 } else { 9.0 };

                // Geothermal heat spikes near active volcanoes / hotspots / magma basins
                let geo_heat = match planet_class {
                    PlanetClass::Volcanic => {
                        let magma_basin = if elev < 120.0 {
                            ((volc - 0.52) / 0.48).clamp(0.0, 1.0)
                        } else {
                            0.0
                        };
                        volc * 310.0 + magma_basin * 420.0
                    }
                    PlanetClass::Toxic => volc * 60.0,
                    _ => {
                        if volc > 0.50 {
                            (volc - 0.50) * 65.0
                        } else {
                            0.0
                        }
                    }
                };

                let mut temp_val = base_lat_temp - alt_cool + anomaly + geo_heat;

                // Real polar maritime / continental thermal physics:
                // - Open high-latitude oceans receive warm poleward gyre transport and resist freezing.
                // - Broad polar continents lose heat quickly (Antarctic isolation + ice-albedo feedback).
                if apply_polar_maritime && polar_w > 0.0 {
                    let gyre = fbm3(p, temp_noise_seed ^ 0x51a7_9901, 2, 2.1, 2.0, 0.5);
                    if elev < 0.0 {
                        let openness = (1.0 - cont * 1.35).clamp(0.0, 1.0);
                        let ocean_warmth = polar_w * openness * (10.5 + gyre * 5.0);
                        let shelf_chill = high_polar_w * near * 4.5;
                        temp_val += ocean_warmth - shelf_chill;
                    } else {
                        temp_val -= high_polar_w * (3.5 + cont * 11.5);
                        if temp_val < -1.5 && abs_lat > 54.0 {
                            let excess = (-1.5 - temp_val).clamp(0.0, 12.0);
                            temp_val -= excess * 0.40 * (0.35 + 0.65 * cont);
                        }
                    }
                }

                row.push(temp_val);
            }
            row
        })
        .collect();

    let mut temperature_c = Vec::with_capacity((width * height) as usize);
    for r in temp_rows {
        temperature_c.extend(r);
    }

    let (wind_u, wind_v) = compute_wind_field(
        width,
        height,
        elevation_m,
        rotation_period_hours,
        seed,
    );

    let (moisture, orographic_effect) = simulate_moisture(
        width,
        height,
        elevation_m,
        &temperature_c,
        &wind_u,
        &wind_v,
        planet_class,
        moisture_mult,
        seed,
    );

    let wind_field = if has_effective_atmos {
        sample_wind_vectors(width, height, &wind_u, &wind_v, &moisture)
    } else {
        Vec::new()
    };

    let (river_flow, river_segments) =
        simulate_rivers(seed, width, height, elevation_m, &moisture, planet_class);

    // Biome classification + cloud density
    let bio_rows: Vec<(Vec<u8>, Vec<f32>)> = (0..height)
        .into_par_iter()
        .map(|y| {
            let v = (y as f32 + 0.5) / (height as f32);
            let lat_rad = (90.0 - v * 180.0).to_radians();
            let lat_cos = lat_rad.cos();
            let lat_sin = lat_rad.sin();
            let row_offset = (y as usize) * (width as usize);
            let mut b_row = Vec::with_capacity(width as usize);
            let mut c_row = Vec::with_capacity(width as usize);

            for x in 0..width {
                let xi = x as usize;
                let idx = row_offset + xi;
                let b = classify_biome(
                    planet_class,
                    elevation_m[idx],
                    temperature_c[idx],
                    moisture[idx],
                    volcanism[idx],
                    continentality[idx],
                    coastal_shelf[idx],
                );
                b_row.push(b);

                let cloud = if !has_effective_atmos {
                    0.0
                } else {
                    // Swirl coordinates subtly along zonal latitudes for realistic cloud bands
                    let p = [
                        lat_cos * lon_cos[xi] * 1.35,
                        lat_sin,
                        lat_cos * lon_sin[xi] * 1.35,
                    ];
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
    let is_habitable_effective = if uses_physical_energy_balance && planet_class != PlanetClass::Earth {
        planet_class.is_habitable()
            && (-15.0..=55.0).contains(&mean_temp_c)
            && surface_pressure_atm >= 0.15
    } else {
        planet_class.is_habitable()
    };

    ClimateOutput {
        temperature_c,
        moisture,
        wind_u,
        wind_v,
        orographic_effect,
        wind_field,
        continentality,
        coastal_shelf,
        biome_id,
        river_flow,
        river_segments,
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
        star,
        is_habitable_effective,
        esi,
    }
}
