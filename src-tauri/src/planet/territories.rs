use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

use super::noise::{dot3, lat_lon_to_vec3, Rng};
use super::types::*;

pub struct TerritoryOutput {
    pub territory_id: Vec<u16>,
    pub is_border: Vec<bool>,
    pub territories: Vec<TerritoryInfo>,
    pub cities: Vec<CityInfo>,
    pub total_population: u64,
}

#[derive(Copy, Clone, Debug)]
struct Node {
    cost: f32,
    idx: usize,
    tid: u16,
    water_hops: u8,
}

impl PartialEq for Node {
    fn eq(&self, other: &Self) -> bool {
        self.cost == other.cost
    }
}
impl Eq for Node {}
impl PartialOrd for Node {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Node {
    fn cmp(&self, other: &Self) -> Ordering {
        // Min-heap by cost
        other
            .cost
            .partial_cmp(&self.cost)
            .unwrap_or(Ordering::Equal)
    }
}

fn hsl_to_rgb_hex(h: f32, s: f32, l: f32) -> (String, [u8; 3]) {
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let hp = (h % 360.0) / 60.0;
    let x = c * (1.0 - ((hp % 2.0) - 1.0).abs());
    let (r1, g1, b1) = match hp as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = l - c * 0.5;
    let rgb = [
        ((r1 + m) * 255.0).clamp(0.0, 255.0) as u8,
        ((g1 + m) * 255.0).clamp(0.0, 255.0) as u8,
        ((b1 + m) * 255.0).clamp(0.0, 255.0) as u8,
    ];
    (format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2]), rgb)
}

pub fn synthesize_name(rng: &mut Rng) -> String {
    const ONSETS: &[&str] = &[
        "Al", "Ar", "Be", "Ca", "Cor", "Da", "El", "Er", "Fa", "Ga", "Hel", "Il", "Ka", "Lo",
        "Ma", "Na", "No", "Or", "Pa", "Ra", "Sa", "Se", "Sol", "Ta", "Thal", "Va", "Ve", "Za",
    ];
    const MIDS: &[&str] = &[
        "ra", "li", "no", "ve", "mi", "so", "ta", "ke", "ro", "la", "ne", "vi", "da", "re", "si",
    ];
    const ENDS: &[&str] = &[
        "ia", "is", "os", "ar", "on", "en", "ra", "na", "va", "ria", "tis", "mar", "nor", "dor",
        "lia", "ea", "um", "an",
    ];
    const PREFIXES: &[&str] = &[
        "", "", "", "", "", "Nova ", "Alta ", "Costa ", "República de ", "União de ", "Federação de ",
    ];

    let prefix = PREFIXES[rng.range_usize(0, PREFIXES.len())];
    let o = ONSETS[rng.range_usize(0, ONSETS.len())];
    let use_mid = rng.next_f32() > 0.42;
    let e = ENDS[rng.range_usize(0, ENDS.len())];
    if use_mid {
        let m = MIDS[rng.range_usize(0, MIDS.len())];
        format!("{prefix}{o}{m}{e}")
    } else {
        format!("{prefix}{o}{e}")
    }
}

pub fn generate_planet_name(seed: u64, planet_class: PlanetClass) -> String {
    let mut rng = Rng::from_seed(seed ^ 0xf00d_beef_1234_5678);
    const ROOTS: &[&str] = &[
        "Aurelia", "Valeria", "Kestrel", "Boreal", "Thalassa", "Veridian", "Solara", "Nyra",
        "Eryndor", "Calisto", "Vesper", "Helios", "Caelum", "Orizon", "Tarsis", "Zephira",
        "Mirai", "Kyros", "Lumina", "Arctis", "Nereid", "Solin", "Dracon", "Altair",
    ];
    let base = ROOTS[rng.range_usize(0, ROOTS.len())];
    let num = rng.range_usize(2, 999);
    let suffix = match planet_class {
        PlanetClass::Terraformed => "IV",
        PlanetClass::Oceanic => "Aqua",
        PlanetClass::Supercontinent => "Prime",
        PlanetClass::ColdHabitable => "Glacia",
        PlanetClass::MarsTerraformed => "Nova",
        _ => "",
    };
    if !suffix.is_empty() && rng.next_f32() > 0.55 {
        format!("{base} {suffix}")
    } else {
        let letter = (b'b' + rng.range_usize(0, 6) as u8) as char;
        format!("{base}-{num}{letter}")
    }
}

pub fn generate_territories(
    seed: u64,
    width: u32,
    height: u32,
    planet_class: PlanetClass,
    elevation_m: &[f32],
    temperature_c: &[f32],
    moisture: &[f32],
    biome_id: &[u8],
    river_flow: &[f32],
    radius_km: f32,
    requested_count: u32,
    enable_territories: bool,
    force_territories: bool,
) -> TerritoryOutput {
    let w = width as usize;
    let h = height as usize;
    let total = w * h;

    if !enable_territories || (!planet_class.is_habitable() && !force_territories) {
        return TerritoryOutput {
            territory_id: vec![0; total],
            is_border: vec![false; total],
            territories: Vec::new(),
            cities: Vec::new(),
            total_population: 0,
        };
    }

    let target_count = requested_count.clamp(2, 28) as usize;
    let mut rng = Rng::from_seed(seed ^ 0x7e22_1702_9911_3344);

    // Build scored candidate cells on land
    let mut candidates: Vec<(usize, f32, [f32; 3], f32, f32)> = Vec::new();
    let step = if total > 250_000 { 4 } else { 3 };
    for y in (0..h).step_by(step) {
        let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
        if lat.abs() > 74.0 && planet_class.is_habitable() {
            continue;
        }
        for x in (0..w).step_by(step) {
            let idx = y * w + x;
            let elev = elevation_m[idx];
            if elev <= 5.0 {
                continue;
            }
            let b = biome_id[idx];
            let temp = temperature_c[idx];
            let moist = moisture[idx];
            let river = river_flow[idx];

            let mut score = 0.25f32 + rng.next_f32() * 0.28;
            if planet_class.is_habitable() {
                if elev < 900.0 {
                    score += 0.35;
                } else if elev > 2600.0 {
                    score -= 0.28;
                }
                if temp >= 5.0 && temp <= 27.0 {
                    score += 0.35;
                } else if temp < -8.0 {
                    score -= 0.4;
                }
                score += moist * 0.25 + river * 0.42;
                if matches!(b, BIOME_POLAR_ICE | BIOME_SNOW_PEAKS) {
                    score -= 0.6;
                }
            } else {
                // Outpost/colony placement on uninhabited planets favors flatter terrain
                if elev < 1800.0 {
                    score += 0.35;
                }
            }
            if score > 0.25 {
                let lon = ((x as f32 + 0.5) / w as f32) * 360.0 - 180.0;
                let vec = lat_lon_to_vec3(lat, lon);
                candidates.push((idx, score, vec, lat, lon));
            }
        }
    }

    if candidates.is_empty() {
        return TerritoryOutput {
            territory_id: vec![0; total],
            is_border: vec![false; total],
            territories: Vec::new(),
            cities: Vec::new(),
            total_population: 0,
        };
    }

    // Farthest-point selection weighted by habitability score
    candidates.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
    let pool_len = candidates.len().min(900);
    let mut capitals: Vec<(usize, [f32; 3], f32, f32)> = Vec::with_capacity(target_count);

    // Pick first capital from top 15
    let first_pick = rng.range_usize(0, pool_len.min(15));
    let first = candidates[first_pick];
    capitals.push((first.0, first.2, first.3, first.4));

    while capitals.len() < target_count {
        let mut best_cand = None;
        let mut best_val = -1.0f32;
        for c in candidates.iter().take(pool_len) {
            let min_ang = capitals
                .iter()
                .map(|cap| dot3(c.2, cap.1).clamp(-1.0, 1.0).acos())
                .fold(f32::INFINITY, f32::min);
            if min_ang < 0.08 {
                continue;
            }
            let val = min_ang * (0.45 + c.1 * 0.55);
            if val > best_val {
                best_val = val;
                best_cand = Some(c);
            }
        }
        if let Some(bc) = best_cand {
            capitals.push((bc.0, bc.2, bc.3, bc.4));
        } else {
            break;
        }
    }

    let actual_count = capitals.len();
    let mut territory_id = vec![0u16; total];
    let mut dist = vec![f32::INFINITY; total];
    let mut heap = BinaryHeap::new();

    for (i, &(idx, _, _, _)) in capitals.iter().enumerate() {
        let tid = (i + 1) as u16;
        territory_id[idx] = tid;
        dist[idx] = 0.0;
        heap.push(Node {
            cost: 0.0,
            idx,
            tid,
            water_hops: 0,
        });
    }

    // Multi-source Dijkstra flood-fill with natural terrain border costs
    let max_water_hops: u8 = if planet_class == PlanetClass::Oceanic { 10 } else { 5 };
    while let Some(cur) = heap.pop() {
        if cur.cost > dist[cur.idx] {
            continue;
        }
        let x = cur.idx % w;
        let y = cur.idx / w;
        let lat_rad = (90.0 - ((y as f32 + 0.5) / h as f32) * 180.0).to_radians();
        let lon_scale = lat_rad.cos().max(0.25);

        for (dx, dy, base_step) in [(-1isize, 0isize, 1.0f32), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0)]
        {
            let ny = y as isize + dy;
            if ny < 0 || ny >= h as isize {
                continue;
            }
            let nx = (x as isize + dx).rem_euclid(w as isize) as usize;
            let nidx = (ny as usize) * w + nx;
            let elev = elevation_m[nidx];
            let is_water = elev <= 0.0;

            let next_water_hops = if is_water {
                if cur.water_hops >= max_water_hops {
                    continue;
                }
                cur.water_hops + 1
            } else {
                0
            };

            // Geometric step corrected for equirectangular longitude squeezing
            let geo_step = if dx != 0 { base_step * lon_scale } else { base_step };
            let terrain_cost = if is_water {
                // Allow coastal islands to join nearby territories without jumping across oceans
                if elev > -450.0 { 4.2 } else { 7.8 }
            } else {
                let elev_penalty = if elev > 2800.0 {
                    4.6
                } else if elev > 1600.0 {
                    2.2
                } else {
                    1.0
                };
                let b = biome_id[nidx];
                let biome_penalty = match b {
                    BIOME_POLAR_ICE | BIOME_SNOW_PEAKS => 4.2,
                    BIOME_DESERT | BIOME_ARID_DUNES => 1.85,
                    BIOME_TROPICAL_FOREST | BIOME_RAINFOREST_TEMP => 1.25,
                    BIOME_ALPINE => 3.1,
                    _ => 1.0,
                };
                let river_bonus = if river_flow[nidx] > 0.42 { 0.72 } else { 1.0 };
                let slope = ((elev - elevation_m[cur.idx]).abs() / 650.0).clamp(0.0, 2.4);
                (elev_penalty * biome_penalty * river_bonus) + slope
            };

            let new_cost = cur.cost + geo_step * terrain_cost;
            if new_cost < dist[nidx] {
                dist[nidx] = new_cost;
                territory_id[nidx] = cur.tid;
                heap.push(Node {
                    cost: new_cost,
                    idx: nidx,
                    tid: cur.tid,
                    water_hops: next_water_hops,
                });
            }
        }
    }

    // Clear water cells so borders stay cleanly on land (except coastal labels)
    for i in 0..total {
        if elevation_m[i] <= 0.0 {
            territory_id[i] = 0;
        }
    }

    // Compute crisp border mask
    let mut is_border = vec![false; total];
    for y in 0..h {
        for x in 0..w {
            let idx = y * w + x;
            let tid = territory_id[idx];
            if tid == 0 {
                continue;
            }
            let right = y * w + ((x + 1) % w);
            let left = y * w + ((x + w - 1) % w);
            let up = if y > 0 { (y - 1) * w + x } else { idx };
            let down = if y + 1 < h { (y + 1) * w + x } else { idx };
            if territory_id[right] != tid
                || territory_id[left] != tid
                || territory_id[up] != tid
                || territory_id[down] != tid
            {
                is_border[idx] = true;
            }
        }
    }

    // Aggregate per-territory stats weighted by spherical cell area
    let d_lat = std::f64::consts::PI / (h as f64);
    let d_lon = 2.0 * std::f64::consts::PI / (w as f64);
    let r2 = (radius_km as f64) * (radius_km as f64);

    let mut areas = vec![0.0f64; actual_count];
    let mut temp_sums = vec![0.0f64; actual_count];
    let mut temp_counts = vec![0u64; actual_count];
    let mut pop_sums = vec![0.0f64; actual_count];
    let mut biome_counts: Vec<HashMap<u8, u64>> = vec![HashMap::new(); actual_count];
    let mut total_land_area = 0.0f64;

    for y in 0..h {
        let lat_rad = (90.0 - ((y as f64 + 0.5) / h as f64) * 180.0).to_radians();
        let cell_area = r2 * lat_rad.cos().max(0.01) * d_lat * d_lon;
        for x in 0..w {
            let idx = y * w + x;
            if elevation_m[idx] <= 0.0 {
                continue;
            }
            total_land_area += cell_area;
            let tid = territory_id[idx];
            if tid == 0 || (tid as usize) > actual_count {
                continue;
            }
            let ti = (tid - 1) as usize;
            areas[ti] += cell_area;
            temp_sums[ti] += temperature_c[idx] as f64;
            temp_counts[ti] += 1;
            *biome_counts[ti].entry(biome_id[idx]).or_insert(0) += 1;

            // Density (people per km²) driven by biome & climate habitability
            let density = if planet_class.is_habitable() {
                let b = biome_id[idx];
                let base_d = match b {
                    BIOME_TEMPERATE_PLAIN => 85.0,
                    BIOME_TEMPERATE_FOREST => 62.0,
                    BIOME_TROPICAL_FOREST => 48.0,
                    BIOME_RAINFOREST_TEMP => 44.0,
                    BIOME_SAVANNA => 42.0,
                    BIOME_BOREAL_FOREST => 14.0,
                    BIOME_DESERT => 6.0,
                    BIOME_TUNDRA => 3.5,
                    BIOME_ALPINE => 5.0,
                    _ => 0.4,
                };
                let elevation_factor = if elevation_m[idx] < 1800.0 { 1.0 } else { 0.48 };
                let temperature_factor = (1.0 - ((temperature_c[idx] as f64 - 16.0).abs() / 42.0)).clamp(0.24, 1.0);
                let moisture_factor = (0.58 + moisture[idx] as f64 * 0.72).clamp(0.58, 1.3);
                let river_factor = 1.0 + river_flow[idx] as f64 * 1.15;
                base_d * elevation_factor * temperature_factor * moisture_factor * river_factor
            } else {
                0.08 // research outposts / domed colonies
            };
            pop_sums[ti] += cell_area * density;
        }
    }

    let mut used_names = HashMap::new();
    let mut territories = Vec::with_capacity(actual_count);
    let mut total_population = 0u64;

    for i in 0..actual_count {
        let mut name = synthesize_name(&mut rng);
        let mut tries = 0;
        while used_names.contains_key(&name) && tries < 10 {
            name = synthesize_name(&mut rng);
            tries += 1;
        }
        used_names.insert(name.clone(), true);

        // Restrained cartographic atlas palette (desaturated, natural parchment/atlas tones)
        let hue = ((i as f32) * 137.508 + rng.range_f32(-6.0, 6.0)).rem_euclid(360.0);
        let sat = rng.range_f32(0.36, 0.50);
        let light = rng.range_f32(0.46, 0.58);
        let (color, _) = hsl_to_rgb_hex(hue, sat, light);

        let dom_biome_id = biome_counts[i]
            .iter()
            .max_by_key(|(_, &c)| c)
            .map(|(&b, _)| b)
            .unwrap_or(BIOME_TEMPERATE_PLAIN);
        let mean_temp = if temp_counts[i] > 0 {
            (temp_sums[i] / temp_counts[i] as f64) as f32
        } else {
            0.0
        };
        let pop = pop_sums[i].round() as u64;
        total_population += pop;
        let land_share = if total_land_area > 0.0 {
            ((areas[i] / total_land_area) * 100.0) as f32
        } else {
            0.0
        };

        territories.push(TerritoryInfo {
            id: (i + 1) as u16,
            name,
            color,
            capital_lat: capitals[i].2,
            capital_lon: capitals[i].3,
            area_km2: areas[i],
            land_share_pct: land_share,
            population: pop,
            dominant_biome: biome_name(dom_biome_id).to_string(),
            mean_temp_c: mean_temp,
        });
    }

    territories.sort_by(|a, b| b.area_km2.partial_cmp(&a.area_km2).unwrap_or(Ordering::Equal));

    // Generate progressive regional cities (tier 2) and towns (tier 3) inside each territory
    let mut cities: Vec<CityInfo> = Vec::with_capacity(actual_count * 5);
    let mut terr_cells: Vec<Vec<(usize, f32, f32, f32, [f32; 3])>> = vec![Vec::new(); actual_count];
    let cstep = if total > 200_000 { 4 } else { 3 };
    for y in (0..h).step_by(cstep) {
        let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
        for x in (0..w).step_by(cstep) {
            let idx = y * w + x;
            let tid = territory_id[idx];
            if tid == 0 || (tid as usize) > actual_count || elevation_m[idx] <= 8.0 {
                continue;
            }
            let ti = (tid - 1) as usize;
            let elev = elevation_m[idx];
            let river = river_flow[idx];
            let temp = temperature_c[idx];
            let mut s = 0.25f32 + rng.next_f32() * 0.25;
            if elev < 950.0 {
                s += 0.30;
            } else if elev > 2400.0 {
                s -= 0.30;
            }
            if temp >= 2.0 && temp <= 28.0 {
                s += 0.25;
            }
            s += river * 0.55;
            let lon = ((x as f32 + 0.5) / w as f32) * 360.0 - 180.0;
            terr_cells[ti].push((idx, s, lat, lon, lat_lon_to_vec3(lat, lon)));
        }
    }

    for t in &territories {
        cities.push(CityInfo {
            name: t.name.clone(),
            territory_id: t.id,
            lat: t.capital_lat,
            lon: t.capital_lon,
            tier: 1,
        });

        let ti = (t.id - 1) as usize;
        let pool = &mut terr_cells[ti];
        if pool.is_empty() {
            continue;
        }
        pool.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
        let mut placed_vecs = vec![lat_lon_to_vec3(t.capital_lat, t.capital_lon)];
        let extra_target = if t.land_share_pct > 10.0 { 4 } else if t.land_share_pct > 5.0 { 3 } else { 2 };
        let mut added = 0usize;

        for cand in pool.iter().take(120) {
            if added >= extra_target {
                break;
            }
            let min_ang = placed_vecs
                .iter()
                .map(|v| dot3(cand.4, *v).clamp(-1.0, 1.0).acos())
                .fold(f32::INFINITY, f32::min);
            if min_ang < 0.085 {
                continue;
            }
            let mut cname = synthesize_name(&mut rng);
            // Strip political prefixes for city names
            for pfx in ["República de ", "União de ", "Federação de "] {
                if let Some(stripped) = cname.strip_prefix(pfx) {
                    cname = stripped.to_string();
                }
            }
            placed_vecs.push(cand.4);
            cities.push(CityInfo {
                name: cname,
                territory_id: t.id,
                lat: cand.2,
                lon: cand.3,
                tier: if added < 2 { 2 } else { 3 },
            });
            added += 1;
        }
    }

    TerritoryOutput {
        territory_id,
        is_border,
        territories,
        cities,
        total_population,
    }
}
