use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanetClass {
    Earth,
    Terraformed,
    Oceanic,
    Supercontinent,
    ColdHabitable,
    MarsTerraformed,
    Arid,
    Volcanic,
    Frozen,
    Barren,
    Toxic,
}

impl PlanetClass {
    pub fn label_pt(self) -> &'static str {
        match self {
            PlanetClass::Earth => "Terra (Parâmetros Reais)",
            PlanetClass::Terraformed => "Terraformado (Tipo Terra)",
            PlanetClass::Oceanic => "Oceânico / Arquipélago",
            PlanetClass::Supercontinent => "Supercontinente",
            PlanetClass::ColdHabitable => "Frio Habitável",
            PlanetClass::MarsTerraformed => "Pós-Terraformação (Marciano)",
            PlanetClass::Arid => "Árido / Desértico",
            PlanetClass::Volcanic => "Vulcânico",
            PlanetClass::Frozen => "Congelado / Glacial",
            PlanetClass::Barren => "Sem Atmosfera (Rochoso)",
            PlanetClass::Toxic => "Tóxico / Estufa Extrema",
        }
    }

    pub fn is_habitable(self) -> bool {
        matches!(
            self,
            PlanetClass::Earth
                | PlanetClass::Terraformed
                | PlanetClass::Oceanic
                | PlanetClass::Supercontinent
                | PlanetClass::ColdHabitable
                | PlanetClass::MarsTerraformed
        )
    }

    pub fn has_liquid_water(self) -> bool {
        matches!(
            self,
            PlanetClass::Earth
                | PlanetClass::Terraformed
                | PlanetClass::Oceanic
                | PlanetClass::Supercontinent
                | PlanetClass::ColdHabitable
                | PlanetClass::MarsTerraformed
                | PlanetClass::Arid
        )
    }

    pub fn has_atmosphere(self) -> bool {
        !matches!(self, PlanetClass::Barren)
    }

    /// Target water coverage ratio (0.0..1.0) before user sea_level_offset
    pub fn base_water_ratio(self) -> f32 {
        match self {
            PlanetClass::Earth => 0.71,
            PlanetClass::Terraformed => 0.70,
            PlanetClass::Oceanic => 0.84,
            PlanetClass::Supercontinent => 0.64,
            PlanetClass::ColdHabitable => 0.68,
            PlanetClass::MarsTerraformed => 0.54,
            PlanetClass::Arid => 0.14,
            PlanetClass::Volcanic => 0.18, // molten lava seas / pools
            PlanetClass::Frozen => 0.45,   // frozen ocean basins
            PlanetClass::Barren => 0.0,
            PlanetClass::Toxic => 0.22,    // sulfuric / acid pools
        }
    }

    /// Target fraction of tectonic plates that are continental
    pub fn continental_fraction(self) -> f32 {
        match self {
            PlanetClass::Earth => 0.42,
            PlanetClass::Terraformed => 0.40,
            PlanetClass::Oceanic => 0.22,
            PlanetClass::Supercontinent => 0.48,
            PlanetClass::ColdHabitable => 0.42,
            PlanetClass::MarsTerraformed => 0.52,
            PlanetClass::Arid => 0.72,
            PlanetClass::Volcanic => 0.60,
            PlanetClass::Frozen => 0.44,
            PlanetClass::Barren => 0.82,
            PlanetClass::Toxic => 0.65,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", content = "class", rename_all = "snake_case")]
pub enum PlanetPreset {
    RandomMix,
    RandomHabitable,
    Fixed(PlanetClass),
}

impl Default for PlanetPreset {
    fn default() -> Self {
        PlanetPreset::RandomMix
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MapLayer {
    Satellite,
    Elevation,
    Infrared,
    Water,
    Biomes,
    Tectonics,
    Territories,
    Atlas,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPhysicsConfig {
    pub radius_earth: f32,
    pub density_g_cm3: f32,
    pub orbital_distance_au: f32,
    pub rotation_period_hours: f32,
    pub axial_tilt_deg: f32,
    pub albedo: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomAtmosphereConfig {
    pub surface_pressure_atm: f32,
    pub n2_pct: f32,
    pub o2_pct: f32,
    pub co2_pct: f32,
    pub ar_pct: f32,
    pub ch4_pct: f32,
    pub so2_pct: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomStarConfig {
    pub name: String,
    pub mass_solar: f32,
    pub radius_solar: f32,
    pub temp_k: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StarInfo {
    pub name: String,
    pub spectral_class: String,
    pub mass_solar: f32,
    pub radius_solar: f32,
    pub temp_k: f32,
    pub luminosity_solar: f32,
    pub color_hex: String,
    pub hz_inner_au: f32,
    pub hz_outer_au: f32,
    pub in_habitable_zone: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindVector {
    pub lat: f32,
    pub lon: f32,
    pub u: f32,
    pub v: f32,
    pub moisture: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotspotInfo {
    pub id: u16,
    pub name: String,
    pub lat: f32,
    pub lon: f32,
    pub is_oceanic: bool,
    pub intensity: f32,
    pub chain_length: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationConfig {
    pub seed: u64,
    #[serde(default)]
    pub preset: PlanetPreset,
    #[serde(default = "default_width")]
    pub width: u32,
    /// Offset in target water coverage fraction (-0.30..+0.30)
    #[serde(default)]
    pub sea_level_offset: f32,
    /// Temperature offset in Celsius (-40.0..+40.0)
    #[serde(default)]
    pub temperature_offset_c: f32,
    /// Number of tectonic plates (6..24)
    #[serde(default = "default_plates")]
    pub tectonic_plates: u32,
    /// Number of discrete volcanic mantle-plume hotspots (0..20)
    #[serde(default = "default_hotspots")]
    pub hotspot_count: u32,
    /// Terrain roughness multiplier (0.5..1.8)
    #[serde(default = "default_roughness")]
    pub roughness: f32,
    /// Moisture multiplier (0.3..1.8)
    #[serde(default = "default_moisture")]
    pub moisture_multiplier: f32,
    /// Number of territories for habitable planets (4..24)
    #[serde(default = "default_territories")]
    pub territory_count: u32,
    /// Whether to generate territories, borders, and settlements
    #[serde(default = "default_true")]
    pub enable_territories: bool,
    /// Allow generating territories even on uninhabited worlds
    #[serde(default)]
    pub force_territories: bool,
    #[serde(default)]
    pub custom_physics: Option<CustomPhysicsConfig>,
    #[serde(default)]
    pub custom_atmosphere: Option<CustomAtmosphereConfig>,
    #[serde(default)]
    pub custom_star: Option<CustomStarConfig>,
}

fn default_true() -> bool {
    true
}

fn default_width() -> u32 {
    1024
}
fn default_plates() -> u32 {
    14
}
fn default_hotspots() -> u32 {
    8
}
fn default_roughness() -> f32 {
    1.0
}
fn default_moisture() -> f32 {
    1.0
}
fn default_territories() -> u32 {
    12
}

impl Default for GenerationConfig {
    fn default() -> Self {
        Self {
            seed: 42_026,
            preset: PlanetPreset::RandomMix,
            width: default_width(),
            sea_level_offset: 0.0,
            temperature_offset_c: 0.0,
            tectonic_plates: default_plates(),
            hotspot_count: default_hotspots(),
            roughness: default_roughness(),
            moisture_multiplier: default_moisture(),
            territory_count: default_territories(),
            enable_territories: true,
            force_territories: false,
            custom_physics: None,
            custom_atmosphere: None,
            custom_star: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GasComponent {
    pub symbol: String,
    pub name: String,
    pub percentage: f32,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiomeShare {
    pub id: u8,
    pub name: String,
    pub color: String,
    pub percentage: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CityInfo {
    pub name: String,
    pub territory_id: u16,
    pub lat: f32,
    pub lon: f32,
    /// 1 = capital, 2 = regional city, 3 = town/outpost
    pub tier: u8,
    pub population: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileRequest {
    pub layer: MapLayer,
    pub lat_min: f32,
    pub lat_max: f32,
    pub lon_min: f32,
    pub lon_max: f32,
    pub tile_width: u32,
    pub tile_height: u32,
    pub zoom: f32,
    #[serde(default)]
    pub life_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerritoryInfo {
    pub id: u16,
    pub name: String,
    pub color: String,
    pub capital_lat: f32,
    pub capital_lon: f32,
    pub area_km2: f64,
    pub land_share_pct: f32,
    pub population: u64,
    pub density_per_km2: f32,
    pub border_style: String,
    pub dominant_biome: String,
    pub mean_temp_c: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlateMeta {
    pub id: u16,
    pub is_continental: bool,
    pub center: [f32; 3],
    pub velocity: [f32; 3],
    pub euler_pole: [f32; 3],
    pub weight: f32,
    pub base_height: f32,
    pub color: [u8; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanetStats {
    pub name: String,
    pub seed: u64,
    pub planet_class: PlanetClass,
    pub class_label: String,
    pub habitable: bool,
    pub esi: f32,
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
    pub mean_temp_c: f32,
    pub min_temp_c: f32,
    pub max_temp_c: f32,
    pub water_coverage_pct: f32,
    pub ice_coverage_pct: f32,
    pub land_coverage_pct: f32,
    pub highest_peak_m: f32,
    pub deepest_trench_m: f32,
    pub mean_elevation_m: f32,
    // Contextual layer telemetry
    pub mean_land_elevation_m: f32,
    pub mean_ocean_depth_m: f32,
    pub lowland_pct: f32,
    pub highland_pct: f32,
    pub mountain_pct: f32,
    pub mean_ir_flux_w_m2: f32,
    pub max_ir_flux_w_m2: f32,
    pub thermal_anomaly_pct: f32,
    pub mean_precipitation_mm_yr: f32,
    pub max_precipitation_mm_yr: f32,
    pub mean_land_moisture_pct: f32,
    pub arid_land_pct: f32,
    pub humid_land_pct: f32,
    pub orographic_rain_pct: f32,
    pub rain_shadow_pct: f32,
    pub river_coverage_pct: f32,
    pub mean_wind_speed_kmh: f32,
    pub continental_plate_count: u32,
    pub oceanic_plate_count: u32,
    pub convergent_zone_pct: f32,
    pub divergent_zone_pct: f32,
    pub active_volcanism_pct: f32,
    pub inhabited_land_pct: f32,
    pub mean_population_density: f32,
    pub peak_population_density: f32,
    pub plate_count: u32,
    pub territory_count: u32,
    pub estimated_population: u64,
    pub generation_ms: u64,
    pub biome_breakdown: Vec<BiomeShare>,
    pub territories: Vec<TerritoryInfo>,
    pub cities: Vec<CityInfo>,
    pub hotspots: Vec<HotspotInfo>,
    pub wind_field: Vec<WindVector>,
    pub star: StarInfo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PointInspection {
    pub lat: f32,
    pub lon: f32,
    pub elevation_m: f32,
    pub is_water: bool,
    pub water_depth_m: f32,
    pub temperature_c: f32,
    pub temperature_k: f32,
    pub ir_flux_w_m2: f32,
    pub moisture: f32,
    pub precipitation_mm_yr: f32,
    pub biome: String,
    pub biome_id: u8,
    pub plate_id: u16,
    pub plate_type: String,
    pub tectonic_stress: f32,
    pub volcanism: f32,
    pub territory_id: u16,
    pub territory_name: Option<String>,
    pub hotspot_name: Option<String>,
    pub river_flow: f32,
    pub wind_dir_label: String,
    pub wind_speed_kmh: f32,
    pub orographic_effect: f32,
    pub population_density_km2: f32,
    pub life_activity_label: String,
}

#[derive(Debug, Clone, Copy)]
pub struct RiverSegment {
    pub u0: f32,
    pub v0: f32,
    pub u1: f32,
    pub v1: f32,
    pub half_width_u: f32,
    pub intensity: f32,
}

#[derive(Debug, Clone)]
pub struct PlanetGrid {
    pub width: u32,
    pub height: u32,
    pub sea_level_m: f32,
    pub elevation_m: Vec<f32>,
    pub temperature_c: Vec<f32>,
    pub moisture: Vec<f32>,
    pub wind_u: Vec<f32>,
    pub wind_v: Vec<f32>,
    pub orographic_effect: Vec<f32>,
    pub continentality: Vec<f32>,
    pub coastal_shelf: Vec<f32>,
    pub biome_id: Vec<u8>,
    pub plate_id: Vec<u16>,
    pub tectonic_stress: Vec<f32>,
    pub volcanism: Vec<f32>,
    pub river_flow: Vec<f32>,
    pub river_segments: Vec<RiverSegment>,
    pub erosion: Vec<f32>,
    pub territory_id: Vec<u16>,
    pub is_border: Vec<bool>,
    pub population_density: Vec<f32>,
    pub population_per_km2: Vec<f32>,
    pub cloud_density: Vec<f32>,
    pub plates: Vec<PlateMeta>,
    pub stats: PlanetStats,
    pub config: GenerationConfig,
}

// Biome IDs (0..22)
pub const BIOME_DEEP_OCEAN: u8 = 0;
pub const BIOME_OCEAN: u8 = 1;
pub const BIOME_COASTAL_SHELF: u8 = 2;
pub const BIOME_SEA_ICE: u8 = 3;
pub const BIOME_POLAR_ICE: u8 = 4;
pub const BIOME_TUNDRA: u8 = 5;
pub const BIOME_BOREAL_FOREST: u8 = 6;
pub const BIOME_TEMPERATE_PLAIN: u8 = 7;
pub const BIOME_TEMPERATE_FOREST: u8 = 8;
pub const BIOME_RAINFOREST_TEMP: u8 = 9;
pub const BIOME_SAVANNA: u8 = 10;
pub const BIOME_DESERT: u8 = 11;
pub const BIOME_TROPICAL_FOREST: u8 = 12;
pub const BIOME_ALPINE: u8 = 13;
pub const BIOME_SNOW_PEAKS: u8 = 14;
// Exotic / uninhabited surface classes
pub const BIOME_LAVA_SEA: u8 = 15;
pub const BIOME_BASALT_PLAIN: u8 = 16;
pub const BIOME_CRATERED_ROCK: u8 = 17;
pub const BIOME_ARID_DUNES: u8 = 18;
pub const BIOME_CRYO_PLAIN: u8 = 19;
pub const BIOME_ACID_POOL: u8 = 20;
pub const BIOME_TOXIC_CRUST: u8 = 21;
pub const BIOME_VOLCANIC_ASH: u8 = 22;

pub fn biome_name(id: u8) -> &'static str {
    match id {
        BIOME_DEEP_OCEAN => "Oceano Profundo",
        BIOME_OCEAN => "Oceano",
        BIOME_COASTAL_SHELF => "Plataforma Costeira",
        BIOME_SEA_ICE => "Gelo Marinho",
        BIOME_POLAR_ICE => "Calota Polar",
        BIOME_TUNDRA => "Tundra",
        BIOME_BOREAL_FOREST => "Floresta Boreal (Taiga)",
        BIOME_TEMPERATE_PLAIN => "Planície Temperada",
        BIOME_TEMPERATE_FOREST => "Floresta Temperada",
        BIOME_RAINFOREST_TEMP => "Floresta Pluvial",
        BIOME_SAVANNA => "Savana",
        BIOME_DESERT => "Deserto",
        BIOME_TROPICAL_FOREST => "Floresta Tropical",
        BIOME_ALPINE => "Montanha Alpina",
        BIOME_SNOW_PEAKS => "Picos Nevados",
        BIOME_LAVA_SEA => "Mar de Lava",
        BIOME_BASALT_PLAIN => "Planície Basáltica",
        BIOME_CRATERED_ROCK => "Rocha Craterizada",
        BIOME_ARID_DUNES => "Dunas Áridas",
        BIOME_CRYO_PLAIN => "Planície Criogênica",
        BIOME_ACID_POOL => "Lago Ácido / Sulfúrico",
        BIOME_TOXIC_CRUST => "Crosta Tóxica",
        BIOME_VOLCANIC_ASH => "Planície de Cinzas",
        _ => "Desconhecido",
    }
}

pub fn biome_color_rgb(id: u8) -> [u8; 3] {
    match id {
        BIOME_DEEP_OCEAN => [11, 34, 78],
        BIOME_OCEAN => [20, 68, 132],
        BIOME_COASTAL_SHELF => [42, 128, 174],
        BIOME_SEA_ICE => [190, 218, 232],
        BIOME_POLAR_ICE => [226, 236, 244],
        BIOME_TUNDRA => [124, 136, 114],
        BIOME_BOREAL_FOREST => [48, 92, 68],
        BIOME_TEMPERATE_PLAIN => [122, 158, 86],
        BIOME_TEMPERATE_FOREST => [58, 118, 62],
        BIOME_RAINFOREST_TEMP => [34, 98, 58],
        BIOME_SAVANNA => [168, 158, 88],
        BIOME_DESERT => [208, 176, 122],
        BIOME_TROPICAL_FOREST => [28, 108, 48],
        BIOME_ALPINE => [126, 116, 106],
        BIOME_SNOW_PEAKS => [238, 242, 246],
        BIOME_LAVA_SEA => [235, 86, 22],
        BIOME_BASALT_PLAIN => [62, 54, 54],
        BIOME_CRATERED_ROCK => [128, 124, 120],
        BIOME_ARID_DUNES => [186, 128, 78],
        BIOME_CRYO_PLAIN => [174, 206, 226],
        BIOME_ACID_POOL => [162, 178, 46],
        BIOME_TOXIC_CRUST => [122, 114, 62],
        BIOME_VOLCANIC_ASH => [84, 74, 68],
        _ => [100, 100, 100],
    }
}

pub fn biome_hex(id: u8) -> String {
    let [r, g, b] = biome_color_rgb(id);
    format!("#{:02x}{:02x}{:02x}", r, g, b)
}
