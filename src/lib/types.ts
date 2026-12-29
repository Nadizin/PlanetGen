export type PlanetClass =
  | 'earth'
  | 'terraformed'
  | 'oceanic'
  | 'supercontinent'
  | 'cold_habitable'
  | 'mars_terraformed'
  | 'arid'
  | 'volcanic'
  | 'frozen'
  | 'barren'
  | 'toxic';

export type PlanetPreset =
  | { mode: 'random_mix' }
  | { mode: 'random_habitable' }
  | { mode: 'fixed'; class: PlanetClass };

export type MapLayer =
  | 'satellite'
  | 'elevation'
  | 'infrared'
  | 'water'
  | 'biomes'
  | 'tectonics'
  | 'territories'
  | 'atlas';

export type ProjectionType =
  | 'equirectangular'
  | 'robinson'
  | 'mollweide'
  | 'mercator'
  | 'natural_earth';

export type ViewMode = '2d' | '3d';
export type TerritoryViewMode = 'political' | 'life_frequency';

export interface CustomPhysicsConfig {
  radiusEarth: number;
  densityGCm3: number;
  orbitalDistanceAu: number;
  rotationPeriodHours: number;
  axialTiltDeg: number;
  albedo: number;
}

export interface CustomAtmosphereConfig {
  surfacePressureAtm: number;
  n2Pct: number;
  o2Pct: number;
  co2Pct: number;
  arPct: number;
  ch4Pct: number;
  so2Pct: number;
}

export interface CustomStarConfig {
  name: string;
  massSolar: number;
  radiusSolar: number;
  tempK: number;
}

export interface StarInfo {
  name: string;
  spectralClass: string;
  massSolar: number;
  radiusSolar: number;
  tempK: number;
  luminositySolar: number;
  colorHex: string;
  hzInnerAu: number;
  hzOuterAu: number;
  inHabitableZone: boolean;
}

export interface WindVector {
  lat: number;
  lon: number;
  u: number;
  v: number;
  moisture: number;
}

export interface HotspotInfo {
  id: number;
  name: string;
  lat: number;
  lon: number;
  isOceanic: boolean;
  intensity: number;
  chainLength: number;
}

export interface GenerationConfig {
  seed: number;
  preset: PlanetPreset;
  width: number;
  seaLevelOffset: number;
  temperatureOffsetC: number;
  tectonicPlates: number;
  hotspotCount: number;
  roughness: number;
  moistureMultiplier: number;
  territoryCount: number;
  enableTerritories: boolean;
  forceTerritories: boolean;
  customPhysics?: CustomPhysicsConfig | null;
  customAtmosphere?: CustomAtmosphereConfig | null;
  customStar?: CustomStarConfig | null;
}

export interface GasComponent {
  symbol: string;
  name: string;
  percentage: number;
  color: string;
}

export interface BiomeShare {
  id: number;
  name: string;
  color: string;
  percentage: number;
}

export interface CityInfo {
  name: string;
  territoryId: number;
  lat: number;
  lon: number;
  tier: number;
  population: number;
}

export interface TileRequest {
  layer: MapLayer;
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
  tileWidth: number;
  tileHeight: number;
  zoom: number;
  lifeMode?: boolean;
}

export interface TerritoryInfo {
  id: number;
  name: string;
  color: string;
  capitalLat: number;
  capitalLon: number;
  areaKm2: number;
  landSharePct: number;
  population: number;
  densityPerKm2: number;
  borderStyle: string;
  dominantBiome: string;
  meanTempC: number;
}

export interface PlanetStats {
  name: string;
  seed: number;
  planetClass: PlanetClass;
  classLabel: string;
  habitable: boolean;
  esi: number;
  massEarth: number;
  radiusKm: number;
  radiusEarth: number;
  densityGCm3: number;
  gravityG: number;
  gravityMS2: number;
  escapeVelocityKmS: number;
  orbitalDistanceAu: number;
  orbitalPeriodDays: number;
  rotationPeriodHours: number;
  axialTiltDeg: number;
  surfacePressureAtm: number;
  albedo: number;
  greenhouseWarmingC: number;
  atmosphere: GasComponent[];
  meanTempC: number;
  minTempC: number;
  maxTempC: number;
  waterCoveragePct: number;
  iceCoveragePct: number;
  landCoveragePct: number;
  highestPeakM: number;
  deepestTrenchM: number;
  meanElevationM: number;
  meanLandElevationM: number;
  meanOceanDepthM: number;
  lowlandPct: number;
  highlandPct: number;
  mountainPct: number;
  meanIrFluxWM2: number;
  maxIrFluxWM2: number;
  thermalAnomalyPct: number;
  meanPrecipitationMmYr: number;
  maxPrecipitationMmYr: number;
  meanLandMoisturePct: number;
  aridLandPct: number;
  humidLandPct: number;
  orographicRainPct: number;
  rainShadowPct: number;
  riverCoveragePct: number;
  meanWindSpeedKmh: number;
  continentalPlateCount: number;
  oceanicPlateCount: number;
  convergentZonePct: number;
  divergentZonePct: number;
  activeVolcanismPct: number;
  inhabitedLandPct: number;
  meanPopulationDensity: number;
  peakPopulationDensity: number;
  plateCount: number;
  territoryCount: number;
  estimatedPopulation: number;
  generationMs: number;
  biomeBreakdown: BiomeShare[];
  territories: TerritoryInfo[];
  cities: CityInfo[];
  hotspots: HotspotInfo[];
  windField: WindVector[];
  star: StarInfo;
}

export interface PointInspection {
  lat: number;
  lon: number;
  elevationM: number;
  isWater: boolean;
  waterDepthM: number;
  temperatureC: number;
  temperatureK: number;
  irFluxWM2: number;
  moisture: number;
  precipitationMmYr: number;
  biome: string;
  biomeId: number;
  plateId: number;
  plateType: string;
  tectonicStress: number;
  volcanism: number;
  territoryId: number;
  territoryName: string | null;
  hotspotName: string | null;
  riverFlow: number;
  windDirLabel: string;
  windSpeedKmh: number;
  orographicEffect: number;
  populationDensityKm2: number;
  lifeActivityLabel: string;
}

export interface GenerateResult {
  stats: PlanetStats;
  width: number;
  height: number;
  thumbnailB64: string;
  config: GenerationConfig;
  historyId: number;
}

export interface HistorySummary {
  id: number;
  name: string;
  seed: number;
  classLabel: string;
  habitable: boolean;
  waterCoveragePct: number;
  meanTempC: number;
  esi: number;
  thumbnailB64: string;
  config: GenerationConfig;
}

export const PLANET_CLASS_OPTIONS: { value: PlanetClass; label: string; habitable: boolean }[] = [
  { value: 'earth', label: 'Terra (Parâmetros Reais)', habitable: true },
  { value: 'terraformed', label: 'Terraformado (Tipo Terra)', habitable: true },
  { value: 'oceanic', label: 'Oceânico / Arquipélago', habitable: true },
  { value: 'supercontinent', label: 'Supercontinente', habitable: true },
  { value: 'cold_habitable', label: 'Frio Habitável', habitable: true },
  { value: 'mars_terraformed', label: 'Pós-Terraformação (Marciano)', habitable: true },
  { value: 'arid', label: 'Árido / Desértico', habitable: false },
  { value: 'frozen', label: 'Congelado / Glacial', habitable: false },
  { value: 'volcanic', label: 'Vulcânico', habitable: false },
  { value: 'barren', label: 'Sem Atmosfera (Rochoso)', habitable: false },
  { value: 'toxic', label: 'Tóxico / Estufa Extrema', habitable: false },
];

export const MAP_LAYERS: { id: MapLayer; label: string; shortLabel: string; key: string }[] = [
  { id: 'satellite', label: 'Satélite', shortLabel: 'Satélite', key: '1' },
  { id: 'elevation', label: 'Relevo / Topografia', shortLabel: 'Relevo', key: '2' },
  { id: 'infrared', label: 'Infravermelho Térmico', shortLabel: 'Infravermelho', key: '3' },
  { id: 'water', label: 'Água & Hidrologia', shortLabel: 'Água', key: '4' },
  { id: 'biomes', label: 'Biomas', shortLabel: 'Biomas', key: '5' },
  { id: 'tectonics', label: 'Placas Tectônicas', shortLabel: 'Tectônica', key: '6' },
  { id: 'territories', label: 'Territórios / Político', shortLabel: 'Territórios', key: '7' },
  { id: 'atlas', label: 'Planisfério (Mapa-Múndi)', shortLabel: 'Planisfério', key: '8' },
];

export const PROJECTIONS: { id: ProjectionType; label: string }[] = [
  { id: 'mollweide', label: 'Mollweide (Equal-Area)' },
  { id: 'natural_earth', label: 'Planisfério (Natural Earth)' },
  { id: 'robinson', label: 'Robinson' },
  { id: 'equirectangular', label: 'Equiretangular' },
  { id: 'mercator', label: 'Mercator' },
];

export const DEFAULT_CONFIG: GenerationConfig = {
  seed: 42026,
  preset: { mode: 'random_mix' },
  width: 1024,
  seaLevelOffset: 0,
  temperatureOffsetC: 0,
  tectonicPlates: 14,
  hotspotCount: 8,
  roughness: 1.0,
  moistureMultiplier: 1.0,
  territoryCount: 12,
  enableTerritories: true,
  forceTerritories: false,
  customPhysics: null,
  customAtmosphere: null,
  customStar: null,
};

export const EARTH_PHYSICS: CustomPhysicsConfig = {
  radiusEarth: 1.0,
  densityGCm3: 5.514,
  orbitalDistanceAu: 1.0,
  rotationPeriodHours: 23.93,
  axialTiltDeg: 23.44,
  albedo: 0.3,
};

export const EARTH_ATMOSPHERE: CustomAtmosphereConfig = {
  surfacePressureAtm: 1.0,
  n2Pct: 78.08,
  o2Pct: 20.95,
  co2Pct: 0.04,
  arPct: 0.93,
  ch4Pct: 0.0,
  so2Pct: 0.0,
};

export const SUN_STAR: CustomStarConfig = {
  name: 'Sol',
  massSolar: 1.0,
  radiusSolar: 1.0,
  tempK: 5778,
};

export const STAR_PRESETS: { id: string; label: string; config: CustomStarConfig }[] = [
  {
    id: 'M',
    label: 'M (Verm.)',
    config: { name: 'Anã Vermelha', massSolar: 0.4, radiusSolar: 0.45, tempK: 3400 },
  },
  {
    id: 'K',
    label: 'K (Laranja)',
    config: { name: 'Anã Laranja', massSolar: 0.72, radiusSolar: 0.74, tempK: 4700 },
  },
  {
    id: 'G',
    label: 'Sol (G)',
    config: { ...SUN_STAR },
  },
  {
    id: 'F',
    label: 'F (Amarelo)',
    config: { name: 'Estrela F5V', massSolar: 1.25, radiusSolar: 1.22, tempK: 6450 },
  },
  {
    id: 'A',
    label: 'A (Branco)',
    config: { name: 'Estrela A2V', massSolar: 1.8, radiusSolar: 1.55, tempK: 8400 },
  },
];

export function makeEarthPresetConfig(seed: number, base?: GenerationConfig): GenerationConfig {
  return {
    ...(base ?? DEFAULT_CONFIG),
    seed,
    preset: { mode: 'fixed', class: 'earth' },
    seaLevelOffset: 0,
    temperatureOffsetC: 0,
    tectonicPlates: 15,
    hotspotCount: 8,
    roughness: 1.0,
    moistureMultiplier: 1.0,
    customPhysics: { ...EARTH_PHYSICS },
    customAtmosphere: { ...EARTH_ATMOSPHERE },
    customStar: { ...SUN_STAR },
  };
}
