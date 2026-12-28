export type PlanetClass =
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

export interface GenerationConfig {
  seed: number;
  preset: PlanetPreset;
  width: number;
  seaLevelOffset: number;
  temperatureOffsetC: number;
  tectonicPlates: number;
  roughness: number;
  moistureMultiplier: number;
  territoryCount: number;
  enableTerritories: boolean;
  forceTerritories: boolean;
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
  plateCount: number;
  territoryCount: number;
  estimatedPopulation: number;
  generationMs: number;
  biomeBreakdown: BiomeShare[];
  territories: TerritoryInfo[];
  cities: CityInfo[];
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
  riverFlow: number;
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
  roughness: 1.0,
  moistureMultiplier: 1.0,
  territoryCount: 12,
  enableTerritories: true,
  forceTerritories: false,
};
