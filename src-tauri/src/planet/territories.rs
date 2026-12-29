use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

use super::noise::{cross3, dot3, lat_lon_to_vec3, normalize3, precompute_lon_sincos, Rng};
use super::types::*;

pub struct TerritoryOutput {
    pub territory_id: Vec<u16>,
    pub is_border: Vec<bool>,
    pub population_density: Vec<f32>,
    pub population_per_km2: Vec<f32>,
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

#[allow(clippy::too_many_arguments)]
pub fn generate_territories(
    seed: u64,
    width: u32,
    height: u32,
    planet_class: PlanetClass,
    elevation_m: &[f32],
    temperature_c: &[f32],
    moisture: &[f32],
    coastal_shelf: &[f32],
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
            population_density: vec![0.0; total],
            population_per_km2: vec![0.0; total],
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
            population_density: vec![0.0; total],
            population_per_km2: vec![0.0; total],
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

    // Multi-source 8-neighbor geodesic Dijkstra flood-fill with natural terrain & river border costs
    let max_water_hops: u8 = if planet_class == PlanetClass::Oceanic { 10 } else { 5 };
    let mut lon_scales = vec![1.0f32; h];
    for y in 0..h {
        let lat_rad = (90.0 - ((y as f32 + 0.5) / h as f32) * 180.0).to_radians();
        lon_scales[y] = lat_rad.cos().max(0.22);
    }

    while let Some(cur) = heap.pop() {
        if cur.cost > dist[cur.idx] {
            continue;
        }
        let x = cur.idx % w;
        let y = cur.idx / w;
        let lon_scale = lon_scales[y];
        let cur_elev = elevation_m[cur.idx];
        let cur_river = river_flow[cur.idx];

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

                let geo_step = ((dx as f32 * lon_scale).powi(2) + (dy as f32).powi(2)).sqrt();
                let terrain_cost = if is_water {
                    if elev > -450.0 { 4.2 } else { 7.8 }
                } else {
                    let elev_penalty = if elev > 2600.0 {
                        4.8
                    } else if elev > 1500.0 {
                        2.3
                    } else {
                        1.0
                    };
                    let b = biome_id[nidx];
                    let biome_penalty = match b {
                        BIOME_POLAR_ICE | BIOME_SNOW_PEAKS => 4.2,
                        BIOME_DESERT | BIOME_ARID_DUNES => 1.85,
                        BIOME_TROPICAL_FOREST | BIOME_RAINFOREST_TEMP => 1.25,
                        BIOME_ALPINE => 3.2,
                        _ => 1.0,
                    };
                    let slope = ((elev - cur_elev).abs() / 560.0).clamp(0.0, 3.0);
                    // Major rivers often serve as natural political boundaries
                    let nriver = river_flow[nidx];
                    let river_barrier = if nriver > 0.54
                        && ((nriver - cur_river).abs() > 0.14 || nriver > 0.62)
                    {
                        3.2 * nriver
                    } else {
                        0.0
                    };
                    (elev_penalty * biome_penalty) + slope + river_barrier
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
    }

    // Clear water cells so borders stay cleanly on land
    for i in 0..total {
        if elevation_m[i] <= 0.0 {
            territory_id[i] = 0;
        }
    }

    // Identify adjacent territory pairs to introduce selective straight/artificial treaty borders
    #[derive(Default)]
    struct PairStats {
        count: u64,
        elev_sum: f64,
        open_count: u64,
        vec_sum: [f64; 3],
        lat_sum: f64,
        sin_lon: f64,
        cos_lon: f64,
    }

    let mut pairs: HashMap<(u16, u16), PairStats> = HashMap::new();
    for y in 0..h {
        let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
        for x in 0..w {
            let idx = y * w + x;
            let a = territory_id[idx];
            if a == 0 {
                continue;
            }
            let right = y * w + ((x + 1) % w);
            let down = if y + 1 < h { (y + 1) * w + x } else { idx };
            for &nb in &[right, down] {
                let b = territory_id[nb];
                if b == 0 || b == a {
                    continue;
                }
                let key = if a < b { (a, b) } else { (b, a) };
                let entry = pairs.entry(key).or_default();
                let lon = ((x as f32 + 0.5) / w as f32) * 360.0 - 180.0;
                let v = lat_lon_to_vec3(lat, lon);
                entry.count += 1;
                entry.elev_sum += elevation_m[idx] as f64;
                let bi = biome_id[idx];
                if elevation_m[idx] < 1100.0
                    || matches!(bi, BIOME_DESERT | BIOME_ARID_DUNES | BIOME_TEMPERATE_PLAIN | BIOME_SAVANNA)
                {
                    entry.open_count += 1;
                }
                entry.vec_sum[0] += v[0] as f64;
                entry.vec_sum[1] += v[1] as f64;
                entry.vec_sum[2] += v[2] as f64;
                entry.lat_sum += lat as f64;
                let lr = lon.to_radians() as f64;
                entry.sin_lon += lr.sin();
                entry.cos_lon += lr.cos();
            }
        }
    }

    enum TreatyKind {
        Parallel(f32),
        Meridian(f32),
        GreatCircle([f32; 3]),
    }

    struct TreatyLine {
        a: u16,
        b: u16,
        a_positive: bool,
        center: [f32; 3],
        max_cos: f32,
        kind: TreatyKind,
    }

    let mut treaty_lines: Vec<TreatyLine> = Vec::new();
    let mut pair_keys: Vec<(u16, u16)> = pairs.keys().copied().collect();
    pair_keys.sort_unstable();

    for (a, b) in pair_keys {
        let st = &pairs[&(a, b)];
        if st.count < 8 {
            continue;
        }
        let mean_elev = st.elev_sum / st.count as f64;
        let open_ratio = st.open_count as f64 / st.count as f64;
        let prob = if !planet_class.is_habitable() {
            0.55
        } else if mean_elev < 1100.0 && open_ratio > 0.55 {
            0.38
        } else if mean_elev < 1500.0 {
            0.22
        } else {
            0.10
        };
        if rng.next_f32() > prob {
            continue;
        }

        let center = normalize3([
            st.vec_sum[0] as f32,
            st.vec_sum[1] as f32,
            st.vec_sum[2] as f32,
        ]);
        let va = capitals[(a - 1) as usize].1;
        let vb = capitals[(b - 1) as usize].1;
        let mid_lat = (st.lat_sum / st.count as f64) as f32;
        let mid_lon = st.sin_lon.atan2(st.cos_lon).to_degrees() as f32;
        let radius_ang = ((st.count as f32 / w as f32) * 2.1).clamp(0.08, 0.24);

        let roll = rng.range_usize(0, 3);
        let (kind, a_positive) = match roll {
            0 => {
                let lat_line = (mid_lat + rng.range_f32(-2.2, 2.2)).clamp(-72.0, 72.0);
                let ap = capitals[(a - 1) as usize].2 >= capitals[(b - 1) as usize].2;
                (TreatyKind::Parallel(lat_line), ap)
            }
            1 => {
                let mut lon_line = mid_lon + rng.range_f32(-3.0, 3.0);
                if lon_line > 180.0 {
                    lon_line -= 360.0;
                } else if lon_line < -180.0 {
                    lon_line += 360.0;
                }
                let d_a = ((capitals[(a - 1) as usize].3 - lon_line + 540.0) % 360.0) - 180.0;
                (TreatyKind::Meridian(lon_line), d_a >= 0.0)
            }
            _ => {
                let diff = [va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]];
                let tang = normalize3(cross3(center, diff));
                let tilt = rng.range_f32(-0.32, 0.32);
                let normal = normalize3([
                    diff[0] + tang[0] * tilt,
                    diff[1] + tang[1] * tilt,
                    diff[2] + tang[2] * tilt,
                ]);
                let ap = dot3(va, normal) >= dot3(vb, normal);
                (TreatyKind::GreatCircle(normal), ap)
            }
        };

        treaty_lines.push(TreatyLine {
            a,
            b,
            a_positive,
            center,
            max_cos: radius_ang.cos(),
            kind,
        });
    }

    // Apply geometric treaty borders in controlled contact bands, yielding to high mountains
    let mut is_treaty_cell = vec![false; total];
    let allow_high_straight = !planet_class.is_habitable();
    if !treaty_lines.is_empty() {
        for y in 0..h {
            let lat = 90.0 - ((y as f32 + 0.5) / h as f32) * 180.0;
            for x in 0..w {
                let idx = y * w + x;
                let tid = territory_id[idx];
                if tid == 0 || elevation_m[idx] <= 0.0 {
                    continue;
                }
                let elev = elevation_m[idx];
                if !allow_high_straight && elev > 2200.0 {
                    continue;
                }
                let lon = ((x as f32 + 0.5) / w as f32) * 360.0 - 180.0;
                let p = lat_lon_to_vec3(lat, lon);

                for tl in &treaty_lines {
                    if tid != tl.a && tid != tl.b {
                        continue;
                    }
                    if dot3(p, tl.center) < tl.max_cos {
                        continue;
                    }
                    let side_val = match tl.kind {
                        TreatyKind::Parallel(lat_line) => lat - lat_line,
                        TreatyKind::Meridian(lon_line) => ((lon - lon_line + 540.0) % 360.0) - 180.0,
                        TreatyKind::GreatCircle(n) => dot3(p, n),
                    };
                    let want_a = if tl.a_positive {
                        side_val >= 0.0
                    } else {
                        side_val < 0.0
                    };
                    let new_tid = if want_a { tl.a } else { tl.b };
                    if new_tid != tid {
                        territory_id[idx] = new_tid;
                    }
                    let near_line = match tl.kind {
                        TreatyKind::Parallel(_) | TreatyKind::Meridian(_) => side_val.abs() < 2.2,
                        TreatyKind::GreatCircle(_) => side_val.abs() < 0.04,
                    };
                    if near_line {
                        is_treaty_cell[idx] = true;
                    }
                    break;
                }
            }
        }
    }

    // 1-pass cleanup of isolated single-pixel enclaves
    let prev_tid = territory_id.clone();
    for y in 0..h {
        for x in 0..w {
            let idx = y * w + x;
            let tid = prev_tid[idx];
            if tid == 0 {
                continue;
            }
            let mut votes: [(u16, u8); 8] = [(0, 0); 8];
            let mut vcount = 0usize;
            let mut land_nb = 0u8;
            let mut same_nb = 0u8;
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
                    let ntid = prev_tid[(ny as usize) * w + nx];
                    if ntid == 0 {
                        continue;
                    }
                    land_nb += 1;
                    if ntid == tid {
                        same_nb += 1;
                    } else {
                        let mut found = false;
                        for entry in votes.iter_mut().take(vcount) {
                            if entry.0 == ntid {
                                entry.1 += 1;
                                found = true;
                                break;
                            }
                        }
                        if !found && vcount < 8 {
                            votes[vcount] = (ntid, 1);
                            vcount += 1;
                        }
                    }
                }
            }
            if land_nb >= 6 && same_nb <= 1 {
                if let Some(&(best_t, best_c)) = votes.iter().take(vcount).max_by_key(|v| v.1) {
                    if best_c >= 5 {
                        territory_id[idx] = best_t;
                    }
                }
            }
        }
    }

    // Compute crisp border mask & border-style classification per territory
    let mut is_border = vec![false; total];
    let mut border_total = vec![0u64; actual_count];
    let mut border_treaty = vec![0u64; actual_count];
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
            let touches_other = (territory_id[right] != 0 && territory_id[right] != tid)
                || (territory_id[left] != 0 && territory_id[left] != tid)
                || (territory_id[up] != 0 && territory_id[up] != tid)
                || (territory_id[down] != 0 && territory_id[down] != tid);
            if touches_other
                || territory_id[right] == 0
                || territory_id[left] == 0
                || territory_id[up] == 0
                || territory_id[down] == 0
            {
                is_border[idx] = true;
            }
            if touches_other && (tid as usize) <= actual_count {
                let ti = (tid - 1) as usize;
                border_total[ti] += 1;
                if is_treaty_cell[idx] {
                    border_treaty[ti] += 1;
                }
            }
        }
    }

    // Build spatial habitability & realistic population density ("Frequência da Vida")
    let has_water = planet_class.has_liquid_water();
    let is_hab = planet_class.is_habitable();
    let mut population_per_km2 = vec![0.0f32; total];
    let mut habitability_score = vec![0.0f32; total];

    for idx in 0..total {
        let elev = elevation_m[idx];
        if elev <= 0.0 {
            continue;
        }
        if is_hab {
            let b = biome_id[idx];
            let base_d = match b {
                BIOME_TEMPERATE_PLAIN => 88.0f32,
                BIOME_TEMPERATE_FOREST => 68.0,
                BIOME_TROPICAL_FOREST => 50.0,
                BIOME_RAINFOREST_TEMP => 46.0,
                BIOME_SAVANNA => 44.0,
                BIOME_BOREAL_FOREST => 15.0,
                BIOME_DESERT => 5.5,
                BIOME_ARID_DUNES => 2.5,
                BIOME_TUNDRA => 3.0,
                BIOME_ALPINE => 4.2,
                BIOME_POLAR_ICE | BIOME_SNOW_PEAKS => 0.15,
                _ => 0.5,
            };
            let elev_f = if elev < 750.0 {
                1.0
            } else if elev < 1800.0 {
                1.0 - ((elev - 750.0) / 1050.0) * 0.45
            } else if elev < 2600.0 {
                0.55 - ((elev - 1800.0) / 800.0) * 0.35
            } else {
                0.12
            };
            let temp = temperature_c[idx];
            let temp_f = if (14.0..=22.0).contains(&temp) {
                1.0
            } else if temp < 14.0 {
                ((temp + 12.0) / 26.0).clamp(0.06, 1.0)
            } else {
                ((44.0 - temp) / 22.0).clamp(0.06, 1.0)
            };
            let moist_f = (0.35 + moisture[idx] * 0.95).clamp(0.35, 1.3);
            let river_f = 1.0 + river_flow[idx] * 2.2;
            let coast_f = if has_water {
                1.0 + coastal_shelf[idx] * 0.9
            } else {
                1.0
            };
            let d = (base_d * elev_f * temp_f * moist_f * river_f * coast_f).max(0.05);
            population_per_km2[idx] = d;
            habitability_score[idx] = d;
        } else {
            let flat_f = if elev < 1400.0 { 1.0 } else { 0.3 };
            let d = 0.04 * flat_f;
            population_per_km2[idx] = d;
            habitability_score[idx] = flat_f * 10.0;
        }
    }

    // Preliminary territory names, colors & land shares so we can place cities & urban clusters
    let mut areas = vec![0.0f64; actual_count];
    let mut temp_sums = vec![0.0f64; actual_count];
    let mut temp_counts = vec![0u64; actual_count];
    let mut biome_counts: Vec<HashMap<u8, u64>> = vec![HashMap::new(); actual_count];
    let mut total_land_area = 0.0f64;

    let d_lat = std::f64::consts::PI / (h as f64);
    let d_lon = 2.0 * std::f64::consts::PI / (w as f64);
    let r2 = (radius_km as f64) * (radius_km as f64);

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
        }
    }

    let mut used_names = HashMap::new();
    let mut terr_names = Vec::with_capacity(actual_count);
    let mut terr_colors_hex = Vec::with_capacity(actual_count);
    for i in 0..actual_count {
        let mut name = synthesize_name(&mut rng);
        let mut tries = 0;
        while used_names.contains_key(&name) && tries < 10 {
            name = synthesize_name(&mut rng);
            tries += 1;
        }
        used_names.insert(name.clone(), true);
        terr_names.push(name);

        let hue = ((i as f32) * 137.508 + rng.range_f32(-6.0, 6.0)).rem_euclid(360.0);
        let sat = rng.range_f32(0.36, 0.50);
        let light = rng.range_f32(0.46, 0.58);
        let (color, _) = hsl_to_rgb_hex(hue, sat, light);
        terr_colors_hex.push(color);
    }

    // Generate progressive cities (tier 1 = capital, 2 = regional city, 3 = town/outpost)
    // driven by real spatial habitability
    let mut cities: Vec<CityInfo> = Vec::with_capacity(actual_count * 6);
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
            let jitter = 0.72 + rng.next_f32() * 0.56;
            let s = habitability_score[idx] * jitter;
            let lon = ((x as f32 + 0.5) / w as f32) * 360.0 - 180.0;
            terr_cells[ti].push((idx, s, lat, lon, lat_lon_to_vec3(lat, lon)));
        }
    }

    struct CitySeed {
        lat: f32,
        lon: f32,
        tier: u8,
        vec: [f32; 3],
    }
    let mut city_seeds: Vec<(usize, CitySeed)> = Vec::with_capacity(actual_count * 6);

    for i in 0..actual_count {
        let cap_lat = capitals[i].2;
        let cap_lon = capitals[i].3;
        let cap_vec = capitals[i].1;
        let land_share = if total_land_area > 0.0 {
            ((areas[i] / total_land_area) * 100.0) as f32
        } else {
            0.0
        };
        let cap_city_idx = cities.len();
        cities.push(CityInfo {
            name: terr_names[i].clone(),
            territory_id: (i + 1) as u16,
            lat: cap_lat,
            lon: cap_lon,
            tier: 1,
            population: 0,
        });
        city_seeds.push((
            cap_city_idx,
            CitySeed {
                lat: cap_lat,
                lon: cap_lon,
                tier: 1,
                vec: cap_vec,
            },
        ));

        let pool = &mut terr_cells[i];
        if pool.is_empty() {
            continue;
        }
        pool.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
        let mut placed_vecs = vec![cap_vec];
        let extra_target = if land_share > 12.0 {
            5
        } else if land_share > 6.0 {
            4
        } else {
            3
        };
        let mut added = 0usize;

        for cand in pool.iter().take(160) {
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
            for pfx in ["República de ", "União de ", "Federação de "] {
                if let Some(stripped) = cname.strip_prefix(pfx) {
                    cname = stripped.to_string();
                }
            }
            let tier = if added < 2 { 2 } else { 3 };
            placed_vecs.push(cand.4);
            let cidx = cities.len();
            cities.push(CityInfo {
                name: cname,
                territory_id: (i + 1) as u16,
                lat: cand.2,
                lon: cand.3,
                tier,
                population: 0,
            });
            city_seeds.push((
                cidx,
                CitySeed {
                    lat: cand.2,
                    lon: cand.3,
                    tier,
                    vec: cand.4,
                },
            ));
            added += 1;
        }
    }

    // Add Gaussian urban agglomeration density around every city/colony
    let (lon_cos, lon_sin) = precompute_lon_sincos(w);
    for (_, cs) in &city_seeds {
        let (peak, sigma_rad) = if is_hab {
            match cs.tier {
                1 => (950.0f32, 0.055f32),
                2 => (480.0, 0.038),
                _ => (210.0, 0.025),
            }
        } else {
            match cs.tier {
                1 => (14.0f32, 0.028f32),
                2 => (7.5, 0.020),
                _ => (3.5, 0.015),
            }
        };
        let inv_2s2 = 1.0 / (2.0 * sigma_rad * sigma_rad);
        let max_ang = sigma_rad * 2.8;
        let cos_cut = max_ang.cos();
        let dy_px = ((max_ang / std::f32::consts::PI) * h as f32).ceil() as isize + 1;
        let cy = (((90.0 - cs.lat) / 180.0) * h as f32) as isize;
        let cx = ((((cs.lon + 180.0) / 360.0) * w as f32) as isize).rem_euclid(w as isize);
        let lat_cos_c = cs.lat.to_radians().cos().abs().max(0.18);
        let dx_px = (((max_ang / (2.0 * std::f32::consts::PI)) * w as f32) / lat_cos_c).ceil() as isize + 1;
        let dx_clamped = dx_px.min((w / 4) as isize);

        let y0 = (cy - dy_px).max(0) as usize;
        let y1 = (cy + dy_px).min(h as isize - 1) as usize;
        for y in y0..=y1 {
            let lat_rad = (90.0 - ((y as f32 + 0.5) / h as f32) * 180.0).to_radians();
            let row_cos = lat_rad.cos();
            let row_sin = lat_rad.sin();
            for dx in -dx_clamped..=dx_clamped {
                let x = (cx + dx).rem_euclid(w as isize) as usize;
                let idx = y * w + x;
                if elevation_m[idx] <= 0.0 {
                    continue;
                }
                let p = [row_cos * lon_cos[x], row_sin, row_cos * lon_sin[x]];
                let dp = dot3(p, cs.vec);
                if dp < cos_cut {
                    continue;
                }
                let ang = dp.clamp(-1.0, 1.0).acos();
                population_per_km2[idx] += peak * (-(ang * ang) * inv_2s2).exp();
            }
        }
    }

    // Integrate final territory populations from the spatial density map
    let mut pop_sums = vec![0.0f64; actual_count];
    for y in 0..h {
        let lat_rad = (90.0 - ((y as f64 + 0.5) / h as f64) * 180.0).to_radians();
        let cell_area = r2 * lat_rad.cos().max(0.01) * d_lat * d_lon;
        for x in 0..w {
            let idx = y * w + x;
            if elevation_m[idx] <= 0.0 {
                continue;
            }
            let tid = territory_id[idx];
            if tid == 0 || (tid as usize) > actual_count {
                continue;
            }
            let ti = (tid - 1) as usize;
            pop_sums[ti] += cell_area * (population_per_km2[idx] as f64);
        }
    }

    // Normalize life frequency field [0..1] via log scale for crisp cartographic contrast
    let max_dens = population_per_km2
        .iter()
        .enumerate()
        .filter(|(i, _)| elevation_m[*i] > 0.0)
        .map(|(_, &d)| d)
        .fold(0.0f32, f32::max);
    let peak_ref = if is_hab {
        max_dens.max(250.0)
    } else {
        max_dens.max(4.0)
    };
    let log_peak = (1.0 + peak_ref).ln().max(1e-4);
    let mut population_density = vec![0.0f32; total];
    for i in 0..total {
        if elevation_m[i] > 0.0 && population_per_km2[i] > 0.0 {
            let scale = if is_hab {
                (1.0 + population_per_km2[i]).ln() / log_peak
            } else {
                (1.0 + population_per_km2[i] * 6.0).ln() / (1.0 + peak_ref * 6.0).ln().max(1e-4)
            };
            population_density[i] = scale.clamp(0.0, 1.0);
        }
    }

    // Build final TerritoryInfo list
    let mut territories = Vec::with_capacity(actual_count);
    let mut total_population = 0u64;
    for i in 0..actual_count {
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
        let density_per_km2 = if areas[i] > 1.0 {
            (pop_sums[i] / areas[i]) as f32
        } else {
            0.0
        };
        let land_share = if total_land_area > 0.0 {
            ((areas[i] / total_land_area) * 100.0) as f32
        } else {
            0.0
        };
        let treaty_frac = if border_total[i] > 0 {
            border_treaty[i] as f32 / border_total[i] as f32
        } else {
            0.0
        };
        let border_style = if treaty_frac < 0.08 {
            "Natural"
        } else if treaty_frac < 0.34 {
            "Mista"
        } else {
            "Artificial"
        }
        .to_string();

        territories.push(TerritoryInfo {
            id: (i + 1) as u16,
            name: terr_names[i].clone(),
            color: terr_colors_hex[i].clone(),
            capital_lat: capitals[i].2,
            capital_lon: capitals[i].3,
            area_km2: areas[i],
            land_share_pct: land_share,
            population: pop,
            density_per_km2,
            border_style,
            dominant_biome: biome_name(dom_biome_id).to_string(),
            mean_temp_c: mean_temp,
        });
    }

    // Assign realistic city populations proportional to tier weights inside each territory
    let urban_frac = if is_hab { 0.46f64 } else { 0.78f64 };
    for t in &territories {
        let idxs: Vec<usize> = cities
            .iter()
            .enumerate()
            .filter_map(|(ci, c)| if c.territory_id == t.id { Some(ci) } else { None })
            .collect();
        if idxs.is_empty() {
            continue;
        }
        let mut weights = Vec::with_capacity(idxs.len());
        let mut wsum = 0.0f64;
        for &ci in &idxs {
            let wt = match cities[ci].tier {
                1 => 1.0,
                2 => rng.range_f32(0.38, 0.52) as f64,
                _ => rng.range_f32(0.12, 0.22) as f64,
            };
            weights.push(wt);
            wsum += wt;
        }
        let pool_pop = (t.population as f64) * urban_frac;
        for (k, &ci) in idxs.iter().enumerate() {
            cities[ci].population = ((pool_pop * (weights[k] / wsum.max(1e-6))).round() as u64).max(1);
        }
    }

    territories.sort_by(|a, b| b.area_km2.partial_cmp(&a.area_km2).unwrap_or(Ordering::Equal));
    cities.sort_by(|a, b| b.population.cmp(&a.population));

    TerritoryOutput {
        territory_id,
        is_border,
        population_density,
        population_per_km2,
        territories,
        cities,
        total_population,
    }
}
