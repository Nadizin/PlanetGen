pub mod climate;
pub mod noise;
pub mod renderer;
pub mod tectonics;
pub mod territories;
pub mod types;

use std::collections::HashMap;
use std::time::Instant;

use noise::Rng;
use types::*;

const STEFAN_BOLTZMANN: f64 = 5.670374419e-8;

pub fn pick_planet_class(seed: u64, preset: &PlanetPreset) -> PlanetClass {
    match preset {
        PlanetPreset::Fixed(class) => *class,
        PlanetPreset::RandomHabitable => {
            let mut rng = Rng::from_seed(seed ^ 0xc1a5_5000_0000_0001);
            let r = rng.next_f32();
            if r < 0.42 {
                PlanetClass::Terraformed
            } else if r < 0.62 {
                PlanetClass::Oceanic
            } else if r < 0.78 {
                PlanetClass::Supercontinent
            } else if r < 0.90 {
                PlanetClass::ColdHabitable
            } else {
                PlanetClass::MarsTerraformed
            }
        }
        PlanetPreset::RandomMix => {
            // 75% habitable/terraformed worlds, 25% uninhabited/exotic
            let mut rng = Rng::from_seed(seed ^ 0xc1a5_5000_0000_0002);
            let r = rng.next_f32();
            if r < 0.32 {
                PlanetClass::Terraformed
            } else if r < 0.46 {
                PlanetClass::Oceanic
            } else if r < 0.57 {
                PlanetClass::Supercontinent
            } else if r < 0.67 {
                PlanetClass::ColdHabitable
            } else if r < 0.75 {
                PlanetClass::MarsTerraformed
            } else if r < 0.82 {
                PlanetClass::Arid
            } else if r < 0.88 {
                PlanetClass::Frozen
            } else if r < 0.93 {
                PlanetClass::Volcanic
            } else if r < 0.97 {
                PlanetClass::Barren
            } else {
                PlanetClass::Toxic
            }
        }
    }
}

pub fn generate_planet(config: GenerationConfig) -> PlanetGrid {
    let t0 = Instant::now();
    let width = config.width.clamp(256, 1536);
    let height = (width / 2).max(128);
    let planet_class = pick_planet_class(config.seed, &config.preset);

    let tect = tectonics::simulate_tectonics(
        config.seed,
        width,
        height,
        planet_class,
        config.tectonic_plates,
        config.hotspot_count,
        config.roughness,
        config.sea_level_offset,
    );

    let clim = climate::simulate_climate(
        config.seed,
        width,
        height,
        planet_class,
        &tect.elevation_m,
        &tect.volcanism,
        config.temperature_offset_c,
        config.moisture_multiplier,
        config.custom_physics.as_ref(),
        config.custom_atmosphere.as_ref(),
        config.custom_star.as_ref(),
    );

    let terr = territories::generate_territories(
        config.seed,
        width,
        height,
        planet_class,
        &tect.elevation_m,
        &clim.temperature_c,
        &clim.moisture,
        &clim.coastal_shelf,
        &clim.biome_id,
        &clim.river_flow,
        clim.radius_km,
        config.territory_count,
        config.enable_territories,
        config.force_territories,
    );

    // Aggregate global & contextual statistics weighted by cos(lat) for spherical accuracy
    let w = width as usize;
    let h = height as usize;
    let mut weight_sum = 0.0f64;
    let mut land_w = 0.0f64;
    let mut ocean_w = 0.0f64;
    let mut water_w = 0.0f64;
    let mut ice_w = 0.0f64;
    let mut elev_sum = 0.0f64;
    let mut land_elev_sum = 0.0f64;
    let mut ocean_depth_sum = 0.0f64;
    let mut lowland_w = 0.0f64;
    let mut highland_w = 0.0f64;
    let mut mountain_w = 0.0f64;
    let mut temp_sum = 0.0f64;
    let mut ir_sum = 0.0f64;
    let mut max_ir = 0.0f32;
    let mut thermal_anom_w = 0.0f64;
    let mut precip_sum = 0.0f64;
    let mut max_precip = 0.0f32;
    let mut land_moist_sum = 0.0f64;
    let mut arid_land_w = 0.0f64;
    let mut humid_land_w = 0.0f64;
    let mut oro_rain_w = 0.0f64;
    let mut rain_shadow_w = 0.0f64;
    let mut river_w = 0.0f64;
    let mut wind_speed_sum = 0.0f64;
    let mut conv_w = 0.0f64;
    let mut div_w = 0.0f64;
    let mut active_volc_w = 0.0f64;
    let mut inhabited_land_w = 0.0f64;
    let mut pop_dens_sum = 0.0f64;
    let mut peak_pop_dens = 0.0f32;
    let mut min_t = f32::INFINITY;
    let mut max_t = f32::NEG_INFINITY;
    let mut min_e = f32::INFINITY;
    let mut max_e = f32::NEG_INFINITY;
    let mut biome_weights: HashMap<u8, f64> = HashMap::new();
    let has_water = planet_class.has_liquid_water();

    for y in 0..h {
        let lat_rad = (90.0 - ((y as f64 + 0.5) / h as f64) * 180.0).to_radians();
        let cw = lat_rad.cos().max(0.01);
        for x in 0..w {
            let idx = y * w + x;
            let e = tect.elevation_m[idx];
            let t = clim.temperature_c[idx];
            let m = clim.moisture[idx];
            let b = clim.biome_id[idx];
            let stress = tect.tectonic_stress[idx];
            let volc = tect.volcanism[idx];
            let wu = clim.wind_u[idx];
            let wv = clim.wind_v[idx];

            weight_sum += cw;
            elev_sum += (e as f64) * cw;
            temp_sum += (t as f64) * cw;

            let tk = ((t + 273.15).max(0.0)) as f64;
            let ir = (0.96 * STEFAN_BOLTZMANN * tk.powi(4)) as f32;
            ir_sum += (ir as f64) * cw;
            if ir > max_ir {
                max_ir = ir;
            }
            if volc > 0.52 {
                thermal_anom_w += cw;
                active_volc_w += cw;
            }
            if stress > 0.18 {
                conv_w += cw;
            } else if stress < -0.18 {
                div_w += cw;
            }

            let ws = (wu * wu + wv * wv).sqrt() * 38.0;
            wind_speed_sum += (ws as f64) * cw;

            if t < min_t {
                min_t = t;
            }
            if t > max_t {
                max_t = t;
            }
            if e < min_e {
                min_e = e;
            }
            if e > max_e {
                max_e = e;
            }
            if has_water && e < 0.0 {
                water_w += cw;
                ocean_w += cw;
                ocean_depth_sum += (-e as f64) * cw;
            } else if e > 0.0 || !has_water {
                land_w += cw;
                land_elev_sum += (e.max(0.0) as f64) * cw;
                if e < 800.0 {
                    lowland_w += cw;
                } else if e < 2200.0 {
                    highland_w += cw;
                } else {
                    mountain_w += cw;
                }

                let precip = m * 2850.0;
                precip_sum += (precip as f64) * cw;
                if precip > max_precip {
                    max_precip = precip;
                }
                land_moist_sum += (m as f64) * cw;
                if m < 0.30 {
                    arid_land_w += cw;
                } else if m > 0.62 {
                    humid_land_w += cw;
                }
                if clim.orographic_effect[idx] > 0.22 {
                    oro_rain_w += cw;
                } else if clim.orographic_effect[idx] < -0.22 {
                    rain_shadow_w += cw;
                }
                if has_water && clim.river_flow[idx] > 0.54 {
                    river_w += cw;
                }

                let pd = terr.population_per_km2[idx];
                pop_dens_sum += (pd as f64) * cw;
                if pd > peak_pop_dens {
                    peak_pop_dens = pd;
                }
                if pd >= 1.5 || (!planet_class.is_habitable() && pd >= 0.5) {
                    inhabited_land_w += cw;
                }
            }
            if matches!(b, BIOME_POLAR_ICE | BIOME_SEA_ICE | BIOME_SNOW_PEAKS) {
                ice_w += cw;
            }
            *biome_weights.entry(b).or_insert(0.0) += cw;
        }
    }

    let water_pct = ((water_w / weight_sum) * 100.0) as f32;
    let ice_pct = ((ice_w / weight_sum) * 100.0) as f32;
    let land_pct = (100.0 - water_pct).max(0.0);
    let land_den = land_w.max(1e-6);
    let ocean_den = ocean_w.max(1e-6);
    let continental_plate_count = tect.plates.iter().filter(|p| p.is_continental).count() as u32;
    let oceanic_plate_count = (tect.plates.len() as u32).saturating_sub(continental_plate_count);

    let mut biome_breakdown: Vec<BiomeShare> = biome_weights
        .into_iter()
        .map(|(id, bw)| BiomeShare {
            id,
            name: biome_name(id).to_string(),
            color: biome_hex(id),
            percentage: ((bw / weight_sum) * 100.0) as f32,
        })
        .collect();
    biome_breakdown.sort_by(|a, b| {
        b.percentage
            .partial_cmp(&a.percentage)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let name = territories::generate_planet_name(config.seed, planet_class);
    let generation_ms = t0.elapsed().as_millis() as u64;

    let stats = PlanetStats {
        name,
        seed: config.seed,
        planet_class,
        class_label: planet_class.label_pt().to_string(),
        habitable: clim.is_habitable_effective,
        esi: clim.esi,
        mass_earth: clim.mass_earth,
        radius_km: clim.radius_km,
        radius_earth: clim.radius_earth,
        density_g_cm3: clim.density_g_cm3,
        gravity_g: clim.gravity_g,
        gravity_m_s2: clim.gravity_m_s2,
        escape_velocity_km_s: clim.escape_velocity_km_s,
        orbital_distance_au: clim.orbital_distance_au,
        orbital_period_days: clim.orbital_period_days,
        rotation_period_hours: clim.rotation_period_hours,
        axial_tilt_deg: clim.axial_tilt_deg,
        surface_pressure_atm: clim.surface_pressure_atm,
        albedo: clim.albedo,
        greenhouse_warming_c: clim.greenhouse_warming_c,
        atmosphere: clim.atmosphere,
        mean_temp_c: (temp_sum / weight_sum) as f32,
        min_temp_c: min_t,
        max_temp_c: max_t,
        water_coverage_pct: water_pct,
        ice_coverage_pct: ice_pct,
        land_coverage_pct: land_pct,
        highest_peak_m: max_e,
        deepest_trench_m: min_e,
        mean_elevation_m: (elev_sum / weight_sum) as f32,
        mean_land_elevation_m: if land_w > 0.0 { (land_elev_sum / land_den) as f32 } else { 0.0 },
        mean_ocean_depth_m: if ocean_w > 0.0 { (ocean_depth_sum / ocean_den) as f32 } else { 0.0 },
        lowland_pct: if land_w > 0.0 { ((lowland_w / land_den) * 100.0) as f32 } else { 0.0 },
        highland_pct: if land_w > 0.0 { ((highland_w / land_den) * 100.0) as f32 } else { 0.0 },
        mountain_pct: if land_w > 0.0 { ((mountain_w / land_den) * 100.0) as f32 } else { 0.0 },
        mean_ir_flux_w_m2: (ir_sum / weight_sum) as f32,
        max_ir_flux_w_m2: max_ir,
        thermal_anomaly_pct: ((thermal_anom_w / weight_sum) * 100.0) as f32,
        mean_precipitation_mm_yr: if land_w > 0.0 { (precip_sum / land_den) as f32 } else { 0.0 },
        max_precipitation_mm_yr: max_precip,
        mean_land_moisture_pct: if land_w > 0.0 { ((land_moist_sum / land_den) * 100.0) as f32 } else { 0.0 },
        arid_land_pct: if land_w > 0.0 { ((arid_land_w / land_den) * 100.0) as f32 } else { 0.0 },
        humid_land_pct: if land_w > 0.0 { ((humid_land_w / land_den) * 100.0) as f32 } else { 0.0 },
        orographic_rain_pct: if land_w > 0.0 { ((oro_rain_w / land_den) * 100.0) as f32 } else { 0.0 },
        rain_shadow_pct: if land_w > 0.0 { ((rain_shadow_w / land_den) * 100.0) as f32 } else { 0.0 },
        river_coverage_pct: if land_w > 0.0 { ((river_w / land_den) * 100.0) as f32 } else { 0.0 },
        mean_wind_speed_kmh: (wind_speed_sum / weight_sum) as f32,
        continental_plate_count,
        oceanic_plate_count,
        convergent_zone_pct: ((conv_w / weight_sum) * 100.0) as f32,
        divergent_zone_pct: ((div_w / weight_sum) * 100.0) as f32,
        active_volcanism_pct: ((active_volc_w / weight_sum) * 100.0) as f32,
        inhabited_land_pct: if land_w > 0.0 { ((inhabited_land_w / land_den) * 100.0) as f32 } else { 0.0 },
        mean_population_density: if land_w > 0.0 { (pop_dens_sum / land_den) as f32 } else { 0.0 },
        peak_population_density: peak_pop_dens,
        plate_count: tect.plates.len() as u32,
        territory_count: terr.territories.len() as u32,
        estimated_population: terr.total_population,
        generation_ms,
        biome_breakdown,
        territories: terr.territories,
        cities: terr.cities,
        hotspots: tect.hotspots,
        wind_field: clim.wind_field,
        star: clim.star,
    };

    PlanetGrid {
        width,
        height,
        sea_level_m: tect.sea_level_m,
        elevation_m: tect.elevation_m,
        temperature_c: clim.temperature_c,
        moisture: clim.moisture,
        wind_u: clim.wind_u,
        wind_v: clim.wind_v,
        orographic_effect: clim.orographic_effect,
        continentality: clim.continentality,
        coastal_shelf: clim.coastal_shelf,
        biome_id: clim.biome_id,
        plate_id: tect.plate_id,
        tectonic_stress: tect.tectonic_stress,
        volcanism: tect.volcanism,
        river_flow: clim.river_flow,
        river_segments: clim.river_segments,
        erosion: tect.erosion,
        territory_id: terr.territory_id,
        is_border: terr.is_border,
        population_density: terr.population_density,
        population_per_km2: terr.population_per_km2,
        cloud_density: clim.cloud_density,
        plates: tect.plates,
        stats,
        config: GenerationConfig {
            width,
            ..config
        },
    }
}

pub fn inspect_point(grid: &PlanetGrid, lat: f32, lon: f32) -> PointInspection {
    let lat_c = lat.clamp(-90.0, 90.0);
    let mut lon_c = ((lon + 180.0).rem_euclid(360.0)) - 180.0;
    if lon_c == -180.0 && lon > 0.0 {
        lon_c = 180.0;
    }

    let u = ((lon_c + 180.0) / 360.0).clamp(0.0, 0.999999);
    let v = ((90.0 - lat_c) / 180.0).clamp(0.0, 0.999999);

    let x = ((u * grid.width as f32).floor() as usize).min(grid.width as usize - 1);
    let y = ((v * grid.height as f32).floor() as usize).min(grid.height as usize - 1);
    let idx = y * grid.width as usize + x;

    let elev = grid.elevation_m[idx];
    let is_water = grid.stats.planet_class.has_liquid_water() && elev < 0.0;
    let temp_c = grid.temperature_c[idx];
    let temp_k = (temp_c + 273.15).max(0.0);
    // Real Stefan-Boltzmann thermal radiation flux (W/m²) assuming emissivity ~0.96
    let ir_flux = (0.96 * STEFAN_BOLTZMANN * (temp_k as f64).powi(4)) as f32;

    let moist = grid.moisture[idx];
    let precip = moist * 2850.0;
    let bid = grid.biome_id[idx];
    let pid = grid.plate_id[idx];
    let plate_type = grid
        .plates
        .get(pid as usize)
        .map(|p| {
            if p.is_continental {
                "Continental"
            } else {
                "Oceânica"
            }
        })
        .unwrap_or("Desconhecida")
        .to_string();

    let tid = grid.territory_id[idx];
    let territory_name = if tid > 0 {
        grid.stats
            .territories
            .iter()
            .find(|t| t.id == tid)
            .map(|t| t.name.clone())
    } else {
        None
    };

    let p = noise::lat_lon_to_vec3(lat_c, lon_c);
    let hs_cos = 3.8f32.to_radians().cos();
    let hotspot_name = grid.stats.hotspots.iter().find_map(|h| {
        let hp = noise::lat_lon_to_vec3(h.lat, h.lon);
        if noise::dot3(p, hp) > hs_cos {
            Some(format!(
                "{} ({})",
                h.name,
                if h.is_oceanic { "Oceânico" } else { "Continental" }
            ))
        } else {
            None
        }
    });

    let wu = grid.wind_u[idx];
    let wv = grid.wind_v[idx];
    let wind_speed_kmh = (wu * wu + wv * wv).sqrt() * 38.0;
    let wind_dir_label = if wind_speed_kmh < 2.0 {
        "Calmo".to_string()
    } else {
        // Angle toward where wind blows (u: +E, v: +N)
        let deg = wv.atan2(wu).to_degrees().rem_euclid(360.0);
        let dir = match ((deg + 22.5) / 45.0) as usize % 8 {
            0 => "O → L",
            1 => "SO → NE",
            2 => "S → N",
            3 => "SE → NO",
            4 => "L → O",
            5 => "NE → SO",
            6 => "N → S",
            _ => "NO → SE",
        };
        dir.to_string()
    };

    let pop_dens = grid.population_per_km2[idx];
    let norm_life = grid.population_density[idx];
    let life_activity_label = if is_water || pop_dens < 0.01 {
        "Inabitado"
    } else if norm_life >= 0.78 {
        "Polo Urbano"
    } else if norm_life >= 0.56 {
        "Alta"
    } else if norm_life >= 0.34 {
        "Moderada"
    } else if pop_dens >= 0.5 {
        "Esparsa"
    } else {
        "Inabitado"
    }
    .to_string();

    PointInspection {
        lat: lat_c,
        lon: lon_c,
        elevation_m: elev,
        is_water,
        water_depth_m: if is_water { -elev } else { 0.0 },
        temperature_c: temp_c,
        temperature_k: temp_k,
        ir_flux_w_m2: ir_flux,
        moisture: moist * 100.0,
        precipitation_mm_yr: precip,
        biome: biome_name(bid).to_string(),
        biome_id: bid,
        plate_id: pid,
        plate_type,
        tectonic_stress: grid.tectonic_stress[idx],
        volcanism: grid.volcanism[idx],
        territory_id: tid,
        territory_name,
        hotspot_name,
        river_flow: grid.river_flow[idx],
        wind_dir_label,
        wind_speed_kmh,
        orographic_effect: grid.orographic_effect[idx],
        population_density_km2: pop_dens,
        life_activity_label,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_generation() {
        let cfg = GenerationConfig {
            seed: 12345,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        };
        let a = generate_planet(cfg.clone());
        let b = generate_planet(cfg);
        assert_eq!(a.stats.name, b.stats.name);
        assert_eq!(a.elevation_m.len(), 256 * 128);
        assert_eq!(a.elevation_m, b.elevation_m);
        assert_eq!(a.temperature_c, b.temperature_c);
        assert_eq!(a.biome_id, b.biome_id);
        assert_eq!(a.territory_id, b.territory_id);
    }

    #[test]
    fn all_planet_classes_valid() {
        let classes = [
            PlanetClass::Terraformed,
            PlanetClass::Oceanic,
            PlanetClass::Supercontinent,
            PlanetClass::ColdHabitable,
            PlanetClass::MarsTerraformed,
            PlanetClass::Arid,
            PlanetClass::Volcanic,
            PlanetClass::Frozen,
            PlanetClass::Barren,
            PlanetClass::Toxic,
        ];
        for (i, cls) in classes.into_iter().enumerate() {
            let grid = generate_planet(GenerationConfig {
                seed: 9000 + i as u64,
                width: 256,
                preset: PlanetPreset::Fixed(cls),
                ..Default::default()
            });
            assert!(grid.stats.esi.is_finite() && (0.0..=1.0).contains(&grid.stats.esi));
            let gas_sum: f32 = grid.stats.atmosphere.iter().map(|g| g.percentage).sum();
            assert!((gas_sum - 100.0).abs() < 0.5, "gas_sum={} for {:?}", gas_sum, cls);
            assert!(grid.stats.mean_temp_c.is_finite());

            if cls == PlanetClass::Terraformed {
                assert!(
                    grid.stats.water_coverage_pct > 55.0 && grid.stats.water_coverage_pct < 82.0,
                    "Unexpected terraformed water%: {}",
                    grid.stats.water_coverage_pct
                );
                assert!(grid.stats.territory_count >= 2);
            }
            if !cls.is_habitable() {
                assert_eq!(grid.stats.territory_count, 0);
            }

            // Every layer returns exact RGBA byte count
            for layer in [
                MapLayer::Satellite,
                MapLayer::Elevation,
                MapLayer::Infrared,
                MapLayer::Water,
                MapLayer::Biomes,
                MapLayer::Tectonics,
                MapLayer::Territories,
                MapLayer::Atlas,
            ] {
                let buf = renderer::render_layer_rgba(&grid, layer);
                assert_eq!(buf.len(), 256 * 128 * 4);
            }
        }
    }

    #[test]
    fn inspect_edge_coordinates() {
        let grid = generate_planet(GenerationConfig {
            seed: 777,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        for (lat, lon) in [
            (90.0, 0.0),
            (-90.0, 0.0),
            (0.0, 180.0),
            (0.0, -180.0),
            (95.0, 370.0),
            (-95.0, -540.0),
        ] {
            let p = inspect_point(&grid, lat, lon);
            assert!(p.elevation_m.is_finite());
            assert!(p.temperature_k >= 0.0);
            assert!(p.ir_flux_w_m2.is_finite());
        }
    }

    #[test]
    fn region_tile_and_normalmap_valid() {
        let grid = generate_planet(GenerationConfig {
            seed: 4242,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        assert!(!grid.stats.cities.is_empty());

        let nm = renderer::render_normalmap_rgba(&grid);
        assert_eq!(nm.len(), 256 * 128 * 4);

        for layer in [MapLayer::Satellite, MapLayer::Territories] {
            let tile = renderer::render_region_tile_rgba(
                &grid,
                &TileRequest {
                    layer,
                    lat_min: -20.0,
                    lat_max: 25.0,
                    lon_min: 160.0, // tests antimeridian wrap!
                    lon_max: 210.0,
                    tile_width: 256,
                    tile_height: 192,
                    zoom: 3.5,
                    life_mode: false,
                },
            );
            assert_eq!(tile.len(), 256 * 192 * 4);
        }
    }

    #[test]
    fn smoothstep_ascending_and_descending() {
        assert!((renderer::smoothstep(0.0, 1.0, 0.0) - 0.0).abs() < 1e-5);
        assert!((renderer::smoothstep(0.0, 1.0, 1.0) - 1.0).abs() < 1e-5);
        assert!((renderer::smoothstep(0.0, 1.0, 0.5) - 0.5).abs() < 1e-5);
        // Descending range: 1.0 when x <= edge1, 0.0 when x >= edge0
        assert!((renderer::smoothstep(-3.0, -12.5, -15.0) - 1.0).abs() < 1e-5);
        assert!((renderer::smoothstep(-3.0, -12.5, 20.0) - 0.0).abs() < 1e-5);
        assert!((renderer::smoothstep(-3.0, -12.5, -7.75) - 0.5).abs() < 0.02);
    }

    #[test]
    fn terraformed_poles_snowy_equator_not_snowy() {
        let grid = generate_planet(GenerationConfig {
            seed: 2026_123,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        let rgba = renderer::render_layer_rgba(&grid, MapLayer::Satellite);
        let w = grid.width as usize;
        let h = grid.height as usize;

        let mut polar_temp_sum = 0.0f64;
        let mut polar_temp_n = 0u64;
        let mut polar_land_lum = 0.0f64;
        let mut polar_land_n = 0u64;
        let mut eq_temp_sum = 0.0f64;
        let mut eq_temp_n = 0u64;
        let mut eq_land_lum = 0.0f64;
        let mut eq_land_n = 0u64;

        for y in 0..h {
            let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
            for x in 0..w {
                let idx = y * w + x;
                let p = idx * 4;
                let lum = 0.2126 * rgba[p] as f64 + 0.7152 * rgba[p + 1] as f64 + 0.0722 * rgba[p + 2] as f64;
                if lat.abs() > 70.0 {
                    polar_temp_sum += grid.temperature_c[idx] as f64;
                    polar_temp_n += 1;
                    if grid.elevation_m[idx] > 50.0 {
                        polar_land_lum += lum;
                        polar_land_n += 1;
                    }
                } else if lat.abs() < 18.0 {
                    eq_temp_sum += grid.temperature_c[idx] as f64;
                    eq_temp_n += 1;
                    if grid.elevation_m[idx] > 40.0 && grid.elevation_m[idx] < 1400.0 {
                        eq_land_lum += lum;
                        eq_land_n += 1;
                    }
                }
            }
        }
        let avg_polar_t = polar_temp_sum / polar_temp_n.max(1) as f64;
        let avg_eq_t = eq_temp_sum / eq_temp_n.max(1) as f64;
        assert!(
            avg_polar_t < avg_eq_t - 25.0,
            "Poles ({:.1}C) should be >25C colder than equator ({:.1}C)",
            avg_polar_t,
            avg_eq_t
        );
        if polar_land_n > 10 {
            let avg_polar_land = polar_land_lum / polar_land_n as f64;
            assert!(avg_polar_land > 135.0, "Expected snowy polar land, got lum={}", avg_polar_land);
        }
        if eq_land_n > 20 {
            let avg_eq = eq_land_lum / eq_land_n as f64;
            assert!(avg_eq < 155.0, "Expected non-snowy equatorial lowlands, got {}", avg_eq);
        }
    }

    #[test]
    fn polar_open_ocean_not_excessively_frozen() {
        for seed in [42_026u64, 12_345, 77_777, 202_612, 999_001] {
            let grid = generate_planet(GenerationConfig {
                seed,
                width: 256,
                preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
                ..Default::default()
            });
            assert!(
                grid.stats.ice_coverage_pct < 24.0,
                "seed={} ice_coverage_pct={} too high",
                seed,
                grid.stats.ice_coverage_pct
            );
            let w = grid.width as usize;
            let h = grid.height as usize;
            let mut open_n = 0u64;
            let mut liquid_n = 0u64;
            for y in 0..h {
                let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
                if !(60.0..=76.0).contains(&lat.abs()) {
                    continue;
                }
                for x in 0..w {
                    let idx = y * w + x;
                    if grid.elevation_m[idx] < 0.0 && grid.continentality[idx] < 0.15 {
                        open_n += 1;
                        if grid.biome_id[idx] != BIOME_SEA_ICE {
                            liquid_n += 1;
                        }
                    }
                }
            }
            if open_n > 40 {
                let liquid_ratio = liquid_n as f64 / open_n as f64;
                assert!(
                    liquid_ratio > 0.80,
                    "seed={} open polar ocean liquid_ratio={:.2} (expected >0.80)",
                    seed,
                    liquid_ratio
                );
            }
        }
    }

    #[test]
    fn plains_smooth_without_mini_mountain_spam() {
        let grid = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        assert!(
            grid.stats.highest_peak_m > 3200.0,
            "Expected tall tectonic peaks >3200m, got {}",
            grid.stats.highest_peak_m
        );
        let w = grid.width as usize;
        let h = grid.height as usize;
        let mut plains_n = 0u64;
        let mut smooth_n = 0u64;
        for y in 1..(h - 1) {
            for x in 0..w {
                let idx = y * w + x;
                let e = grid.elevation_m[idx];
                if e > 0.0 && e < 900.0 && grid.tectonic_stress[idx].abs() < 0.15 {
                    plains_n += 1;
                    let xm = (x + w - 1) % w;
                    let xp = (x + 1) % w;
                    let max_diff = (e - grid.elevation_m[y * w + xm])
                        .abs()
                        .max((e - grid.elevation_m[y * w + xp]).abs())
                        .max((e - grid.elevation_m[(y - 1) * w + x]).abs())
                        .max((e - grid.elevation_m[(y + 1) * w + x]).abs());
                    if max_diff < 260.0 {
                        smooth_n += 1;
                    }
                }
            }
        }
        assert!(plains_n > 200, "Expected substantial continental plains");
        let smooth_ratio = smooth_n as f64 / plains_n as f64;
        assert!(
            smooth_ratio > 0.50,
            "Expected >50% smooth plains, got {:.2}",
            smooth_ratio
        );
    }

    #[test]
    fn random_hotspots_generated_with_volcanism() {
        let with_hs = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            hotspot_count: 8,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        assert_eq!(with_hs.stats.hotspots.len(), 8);
        for hs in &with_hs.stats.hotspots {
            let pt = inspect_point(&with_hs, hs.lat, hs.lon);
            assert!(
                pt.volcanism > 0.55,
                "Hotspot {} at ({:.1},{:.1}) has low volcanism={:.2}",
                hs.name,
                hs.lat,
                hs.lon,
                pt.volcanism
            );
            assert!(pt.hotspot_name.is_some());
        }

        let no_hs = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            hotspot_count: 0,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        assert!(no_hs.stats.hotspots.is_empty());
    }

    #[test]
    fn disable_territories_produces_empty_territories() {
        let grid = generate_planet(GenerationConfig {
            seed: 42026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            enable_territories: false,
            force_territories: true,
            ..Default::default()
        });
        assert_eq!(grid.stats.territory_count, 0);
        assert!(grid.stats.territories.is_empty());
        assert!(grid.stats.cities.is_empty());
        assert_eq!(grid.stats.estimated_population, 0);
    }

    #[test]
    #[ignore]
    fn export_readme_preview() {
        let grid = generate_planet(GenerationConfig {
            seed: 42026,
            width: 1280,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            enable_territories: true,
            ..Default::default()
        });
        let rgba = renderer::render_layer_rgba(&grid, MapLayer::Satellite);
        let png = renderer::encode_png(&rgba, grid.width, grid.height);
        let out_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("assets");
        std::fs::create_dir_all(&out_dir).expect("create assets dir");
        std::fs::write(out_dir.join("preview-map.png"), png).expect("write preview-map.png");
    }

    #[test]
    fn earth_sun_preset_exact_parameters() {
        let grid = generate_planet(GenerationConfig {
            seed: 2026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Earth),
            ..Default::default()
        });
        let s = &grid.stats;
        assert!((s.radius_km - 6371.0).abs() < 1.0);
        assert!((s.mass_earth - 1.0).abs() < 0.01);
        assert!((s.gravity_g - 1.0).abs() < 0.01);
        assert!((s.orbital_period_days - 365.256).abs() < 0.5);
        assert!((s.axial_tilt_deg - 23.44).abs() < 0.01);
        assert!((s.surface_pressure_atm - 1.0).abs() < 0.01);
        assert_eq!(s.star.name, "Sol");
        assert!((s.star.temp_k - 5778.0).abs() < 0.1);
        assert!((s.star.luminosity_solar - 1.0).abs() < 0.01);
        assert!(s.star.in_habitable_zone);
        assert!(s.mean_temp_c > 9.0 && s.mean_temp_c < 22.0, "Earth mean temp={}", s.mean_temp_c);
        assert!(s.esi > 0.94, "Earth ESI={}", s.esi);
        assert!(s.water_coverage_pct > 62.0 && s.water_coverage_pct < 80.0);
        let n2 = s.atmosphere.iter().find(|g| g.symbol == "N₂").unwrap().percentage;
        let o2 = s.atmosphere.iter().find(|g| g.symbol == "O₂").unwrap().percentage;
        assert!((n2 - 78.08).abs() < 0.1);
        assert!((o2 - 20.95).abs() < 0.1);
    }

    #[test]
    fn custom_star_and_atmosphere_affect_climate() {
        let cool = generate_planet(GenerationConfig {
            seed: 555,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Earth),
            custom_star: Some(CustomStarConfig {
                name: "Gliese-Test".into(),
                mass_solar: 0.5,
                radius_solar: 0.6,
                temp_k: 3600.0,
            }),
            custom_atmosphere: Some(CustomAtmosphereConfig {
                surface_pressure_atm: 0.5,
                n2_pct: 95.0,
                o2_pct: 5.0,
                co2_pct: 0.0,
                ar_pct: 0.0,
                ch4_pct: 0.0,
                so2_pct: 0.0,
            }),
            ..Default::default()
        });
        let hot = generate_planet(GenerationConfig {
            seed: 555,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Earth),
            custom_star: Some(CustomStarConfig {
                name: "HotStar".into(),
                mass_solar: 1.5,
                radius_solar: 1.3,
                temp_k: 6600.0,
            }),
            custom_atmosphere: Some(CustomAtmosphereConfig {
                surface_pressure_atm: 8.0,
                n2_pct: 20.0,
                o2_pct: 0.0,
                co2_pct: 75.0,
                ar_pct: 0.0,
                ch4_pct: 5.0,
                so2_pct: 0.0,
            }),
            ..Default::default()
        });
        assert!(hot.stats.mean_temp_c > cool.stats.mean_temp_c + 100.0);
        // Kepler's law: higher star mass at same 1 AU -> shorter orbital period
        assert!(hot.stats.orbital_period_days < cool.stats.orbital_period_days);
    }

    #[test]
    fn aux_physical_field_textures_valid() {
        let grid = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        let pa = renderer::render_phys_a_rgba(&grid);
        let pb = renderer::render_phys_b_rgba(&grid);
        assert_eq!(pa.len(), 256 * 128 * 4);
        assert_eq!(pb.len(), 256 * 128 * 4);

        let mut water_ok = 0u64;
        let mut land_ok = 0u64;
        for (i, &e) in grid.elevation_m.iter().enumerate() {
            let r = pa[i * 4];
            if e < 0.0 {
                assert!(r < 128, "underwater pixel encoded as >=128: elev={} r={}", e, r);
                water_ok += 1;
            } else {
                assert!(r >= 128, "land pixel encoded as <128: elev={} r={}", e, r);
                land_ok += 1;
            }
        }
        assert!(water_ok > 1000 && land_ok > 1000);
    }

    #[test]
    fn wind_and_orographic_rain_populated() {
        let grid = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        assert!(!grid.stats.wind_field.is_empty());
        for wv in &grid.stats.wind_field {
            assert!(wv.u.is_finite() && wv.v.is_finite() && wv.moisture.is_finite());
        }
        let pt = inspect_point(&grid, 15.0, 20.0);
        assert!(pt.wind_speed_kmh.is_finite() && !pt.wind_dir_label.is_empty());
        assert!(pt.orographic_effect.is_finite());
    }

    #[test]
    fn rivers_flow_and_seam_continuity() {
        let grid = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        assert!(grid.river_flow.iter().all(|v| v.is_finite() && *v >= 0.0 && *v <= 1.0));
        let max_river = grid.river_flow.iter().copied().fold(0.0f32, f32::max);
        assert!(max_river > 0.5, "expected active river flow > 0.5, got {}", max_river);
        assert!(
            grid.stats.river_coverage_pct > 0.05 && grid.stats.river_coverage_pct < 12.0,
            "expected slender active river coverage, got {}%",
            grid.stats.river_coverage_pct
        );
        assert!(
            !grid.river_segments.is_empty(),
            "expected extracted vector river segments"
        );
        for seg in &grid.river_segments {
            assert!(
                seg.u0.is_finite()
                    && seg.v0.is_finite()
                    && seg.u1.is_finite()
                    && seg.v1.is_finite()
                    && seg.half_width_u.is_finite()
                    && seg.half_width_u > 0.0
                    && seg.intensity.is_finite()
            );
        }

        let w = grid.width as usize;
        let h = grid.height as usize;
        let sat = renderer::render_layer_rgba(&grid, MapLayer::Satellite);
        let nm = renderer::render_normalmap_rgba(&grid);

        // Compare seam jump (col 0 vs col w-1) against interior column-jump distribution
        let avg_col_diff = |buf: &[u8], x0: usize, x1: usize| -> f32 {
            let mut sum = 0.0f32;
            for y in 0..h {
                let i0 = (y * w + x0) * 4;
                let i1 = (y * w + x1) * 4;
                sum += (buf[i0] as f32 - buf[i1] as f32).abs()
                    + (buf[i0 + 1] as f32 - buf[i1 + 1] as f32).abs()
                    + (buf[i0 + 2] as f32 - buf[i1 + 2] as f32).abs();
            }
            sum / (h as f32 * 3.0)
        };
        let check_seam = |buf: &[u8], name: &str| {
            let seam = avg_col_diff(buf, 0, w - 1);
            let mut interior_max = 0.0f32;
            let mut interior_sum = 0.0f32;
            for x in 1..w {
                let d = avg_col_diff(buf, x, x - 1);
                interior_sum += d;
                if d > interior_max {
                    interior_max = d;
                }
            }
            let interior_avg = interior_sum / (w - 1) as f32;
            assert!(
                seam <= interior_max * 1.15 + 2.0,
                "unexpected seam spike in {}: seam={} interior_avg={} interior_max={}",
                name,
                seam,
                interior_avg,
                interior_max
            );
        };
        check_seam(&sat, "Satellite");
        check_seam(&nm, "NormalMap");
    }

    #[test]
    fn volcanic_magma_localized() {
        let grid = generate_planet(GenerationConfig {
            seed: 7331,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Volcanic),
            ..Default::default()
        });
        let total = grid.biome_id.len();
        let lava_cells = grid.biome_id.iter().filter(|&&b| b == BIOME_LAVA_SEA).count();
        let basalt_cells = grid
            .biome_id
            .iter()
            .filter(|&&b| b == BIOME_BASALT_PLAIN || b == BIOME_VOLCANIC_ASH)
            .count();
        assert!(lava_cells < total / 2, "lava should be localized, got {}/{}", lava_cells, total);
        assert!(basalt_cells > total / 3, "expected substantial cooled basalt/ash, got {}/{}", basalt_cells, total);
    }

    #[test]
    fn hybrid_territories_and_life_frequency() {
        let grid = generate_planet(GenerationConfig {
            seed: 98765,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            territory_count: 14,
            ..Default::default()
        });
        assert!(grid.stats.territory_count >= 2);
        assert!(grid.population_density.len() == 256 * 128);
        assert!(grid
            .population_density
            .iter()
            .all(|v| v.is_finite() && *v >= 0.0 && *v <= 1.0));
        assert!(grid.stats.inhabited_land_pct > 0.0);
        assert!(!grid.stats.cities.is_empty());
        assert!(grid.stats.cities.iter().all(|c| c.population > 0));
        for t in &grid.stats.territories {
            assert!(matches!(t.border_style.as_str(), "Natural" | "Mista" | "Artificial"));
            assert!(t.density_per_km2.is_finite() && t.density_per_km2 >= 0.0);
        }

        let lf = renderer::render_life_frequency_rgba(&grid);
        assert_eq!(lf.len(), 256 * 128 * 4);
        let tile_lf = renderer::render_region_tile_rgba(
            &grid,
            &TileRequest {
                layer: MapLayer::Territories,
                lat_min: -30.0,
                lat_max: 30.0,
                lon_min: -40.0,
                lon_max: 40.0,
                tile_width: 256,
                tile_height: 128,
                zoom: 2.5,
                life_mode: true,
            },
        );
        assert_eq!(tile_lf.len(), 256 * 128 * 4);
    }

    #[test]
    fn contextual_stats_fields_finite() {
        let grid = generate_planet(GenerationConfig {
            seed: 2026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Earth),
            ..Default::default()
        });
        let s = &grid.stats;
        for val in [
            s.mean_land_elevation_m,
            s.mean_ocean_depth_m,
            s.lowland_pct,
            s.highland_pct,
            s.mountain_pct,
            s.mean_ir_flux_w_m2,
            s.max_ir_flux_w_m2,
            s.thermal_anomaly_pct,
            s.mean_precipitation_mm_yr,
            s.max_precipitation_mm_yr,
            s.mean_land_moisture_pct,
            s.arid_land_pct,
            s.humid_land_pct,
            s.orographic_rain_pct,
            s.rain_shadow_pct,
            s.river_coverage_pct,
            s.mean_wind_speed_kmh,
            s.convergent_zone_pct,
            s.divergent_zone_pct,
            s.active_volcanism_pct,
            s.inhabited_land_pct,
            s.mean_population_density,
            s.peak_population_density,
        ] {
            assert!(val.is_finite(), "non-finite stat value found");
        }
        assert_eq!(
            s.continental_plate_count + s.oceanic_plate_count,
            s.plate_count
        );
        let pt = inspect_point(&grid, 0.0, 0.0);
        assert!(pt.population_density_km2.is_finite() && !pt.life_activity_label.is_empty());
    }

    #[test]
    fn water_layer_ice_consistent_between_global_and_tile() {
        let grid = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::ColdHabitable),
            ..Default::default()
        });
        let w = grid.width as usize;
        let h = grid.height as usize;
        let global_water = renderer::render_layer_rgba(&grid, MapLayer::Water);

        // Check polar band lat 70..86 has bright icy pixels in global layer
        let count_ice = |buf: &[u8], len_px: usize| -> usize {
            let mut c = 0usize;
            for i in 0..len_px {
                let r = buf[i * 4];
                let g = buf[i * 4 + 1];
                let b = buf[i * 4 + 2];
                if r >= 180 && g >= 200 && b >= 215 {
                    c += 1;
                }
            }
            c
        };
        let mut polar_global_ice = 0usize;
        for y in 0..h {
            let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
            if (70.0..=86.0).contains(&lat) {
                for x in 0..w {
                    let i = (y * w + x) * 4;
                    if global_water[i] >= 180
                        && global_water[i + 1] >= 200
                        && global_water[i + 2] >= 215
                    {
                        polar_global_ice += 1;
                    }
                }
            }
        }
        assert!(polar_global_ice > 50, "expected ice in global polar water layer");

        let tile = renderer::render_region_tile_rgba(
            &grid,
            &TileRequest {
                layer: MapLayer::Water,
                lat_min: 70.0,
                lat_max: 86.0,
                lon_min: -180.0,
                lon_max: 180.0,
                tile_width: 256,
                tile_height: 128,
                zoom: 3.0,
                life_mode: false,
            },
        );
        let tile_ice = count_ice(&tile, 256 * 128);
        assert!(
            tile_ice > 500,
            "expected polar ice to remain visible in zoomed Water tile, got {}",
            tile_ice
        );
    }

    #[test]
    fn city_lights_match_populated_territories() {
        let hab = generate_planet(GenerationConfig {
            seed: 42_026,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Terraformed),
            ..Default::default()
        });
        let lights_hab = renderer::render_city_lights_rgba(&hab);
        assert_eq!(lights_hab.len(), 256 * 128 * 4);
        let lit_pixels = lights_hab
            .chunks_exact(4)
            .filter(|px| px[0] > 40 || px[1] > 30)
            .count();
        assert!(
            lit_pixels > 20,
            "expected city light pixels on habitable planet, got {}",
            lit_pixels
        );
        assert!(
            lit_pixels < (256 * 128) / 8,
            "expected localized city lights (not washing out planet), got {}",
            lit_pixels
        );

        let barren = generate_planet(GenerationConfig {
            seed: 1001,
            width: 256,
            preset: PlanetPreset::Fixed(PlanetClass::Barren),
            ..Default::default()
        });
        let lights_barren = renderer::render_city_lights_rgba(&barren);
        assert_eq!(lights_barren.len(), 256 * 128 * 4);
        assert!(
            lights_barren
                .chunks_exact(4)
                .all(|px| px[0] == 0 && px[1] == 0 && px[2] == 0 && px[3] == 255),
            "expected zero city lights on uninhabited Barren planet"
        );
    }
}
