import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import type {
  GenerateResult,
  GenerationConfig,
  HistorySummary,
  MapLayer,
  PointInspection,
  TileRequest,
} from './types';

export async function generatePlanet(config: GenerationConfig): Promise<GenerateResult> {
  return invoke<GenerateResult>('generate_planet', { config });
}

export async function fetchLayerRgba(layer: MapLayer): Promise<Uint8Array> {
  const res = await invoke<ArrayBuffer>('get_layer_rgba', { layer });
  return new Uint8Array(res);
}

export async function fetchAuxTextureRgba(
  kind:
    | 'heightmap'
    | 'normalmap'
    | 'clouds'
    | 'specular'
    | 'phys_a'
    | 'phys_b'
    | 'life_frequency'
    | 'city_lights',
): Promise<Uint8Array> {
  const res = await invoke<ArrayBuffer>('get_aux_texture_rgba', { kind });
  return new Uint8Array(res);
}

export async function fetchRegionTileRgba(req: TileRequest): Promise<Uint8Array> {
  const res = await invoke<ArrayBuffer>('get_region_tile_rgba', { req });
  return new Uint8Array(res);
}

export async function inspectPoint(lat: number, lon: number): Promise<PointInspection> {
  return invoke<PointInspection>('inspect_point', { lat, lon });
}

export async function getHistory(): Promise<HistorySummary[]> {
  return invoke<HistorySummary[]>('get_history');
}

export async function exportLayerPngWithDialog(
  layer: MapLayer,
  planetName: string,
): Promise<string | null> {
  const safeName = planetName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const filePath = await save({
    title: 'Exportar Mapa em PNG',
    defaultPath: `${safeName || 'planet'}-${layer}.png`,
    filters: [{ name: 'Imagem PNG', extensions: ['png'] }],
  });
  if (!filePath) return null;
  return invoke<string>('export_layer_png', { layer, filePath });
}
