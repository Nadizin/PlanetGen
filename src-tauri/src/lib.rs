pub mod planet;

use std::sync::Mutex;

use planet::renderer;
use planet::types::{GenerationConfig, MapLayer, PlanetGrid, PlanetStats, PointInspection, TileRequest};
use serde::Serialize;
use tauri::ipc::Response;
use tauri::State;

struct SavedPlanetEntry {
    config: GenerationConfig,
    stats: PlanetStats,
    thumbnail_b64: String,
    id: u64,
}

struct PlanetStore {
    current: Option<PlanetGrid>,
    history: Vec<SavedPlanetEntry>,
    next_id: u64,
}

pub struct AppState(Mutex<PlanetStore>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateResult {
    pub stats: PlanetStats,
    pub width: u32,
    pub height: u32,
    pub thumbnail_b64: String,
    pub config: GenerationConfig,
    pub history_id: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySummary {
    pub id: u64,
    pub name: String,
    pub seed: u64,
    pub class_label: String,
    pub habitable: bool,
    pub water_coverage_pct: f32,
    pub mean_temp_c: f32,
    pub esi: f32,
    pub thumbnail_b64: String,
    pub config: GenerationConfig,
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[tauri::command]
fn generate_planet(
    state: State<'_, AppState>,
    config: GenerationConfig,
) -> Result<GenerateResult, String> {
    let grid = planet::generate_planet(config);
    let thumb_png = renderer::render_thumbnail_png(&grid, 192, 96);
    let thumbnail_b64 = format!("data:image/png;base64,{}", base64_encode(&thumb_png));

    let stats = grid.stats.clone();
    let width = grid.width;
    let height = grid.height;
    let out_config = grid.config.clone();

    let mut store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    let history_id = store.next_id;
    store.next_id += 1;

    // Avoid duplicating exact same seed+class+sliders back-to-back at the top
    let already_exists = store.history.iter().any(|h| {
        h.config.seed == out_config.seed
            && h.config.preset == out_config.preset
            && (h.config.sea_level_offset - out_config.sea_level_offset).abs() < 0.001
            && (h.config.temperature_offset_c - out_config.temperature_offset_c).abs() < 0.01
            && h.config.tectonic_plates == out_config.tectonic_plates
            && h.config.force_territories == out_config.force_territories
            && h.config.territory_count == out_config.territory_count
    });

    if !already_exists {
        store.history.insert(
            0,
            SavedPlanetEntry {
                id: history_id,
                config: out_config.clone(),
                stats: stats.clone(),
                thumbnail_b64: thumbnail_b64.clone(),
            },
        );
        if store.history.len() > 24 {
            store.history.truncate(24);
        }
    }

    store.current = Some(grid);

    Ok(GenerateResult {
        stats,
        width,
        height,
        thumbnail_b64,
        config: out_config,
        history_id,
    })
}

#[tauri::command]
fn get_layer_rgba(state: State<'_, AppState>, layer: MapLayer) -> Result<Response, String> {
    let store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    let grid = store
        .current
        .as_ref()
        .ok_or_else(|| "Nenhum planeta gerado ainda".to_string())?;
    let bytes = renderer::render_layer_rgba(grid, layer);
    Ok(Response::new(bytes))
}

#[tauri::command]
fn get_aux_texture_rgba(state: State<'_, AppState>, kind: String) -> Result<Response, String> {
    let store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    let grid = store
        .current
        .as_ref()
        .ok_or_else(|| "Nenhum planeta gerado ainda".to_string())?;
    let bytes = match kind.as_str() {
        "heightmap" => renderer::render_heightmap_rgba(grid),
        "normalmap" => renderer::render_normalmap_rgba(grid),
        "clouds" => renderer::render_clouds_rgba(grid),
        "specular" => renderer::render_specular_rgba(grid),
        _ => return Err(format!("Textura auxiliar desconhecida: {kind}")),
    };
    Ok(Response::new(bytes))
}

#[tauri::command]
fn get_region_tile_rgba(
    state: State<'_, AppState>,
    req: TileRequest,
) -> Result<Response, String> {
    let store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    let grid = store
        .current
        .as_ref()
        .ok_or_else(|| "Nenhum planeta gerado ainda".to_string())?;
    let bytes = renderer::render_region_tile_rgba(grid, &req);
    Ok(Response::new(bytes))
}

#[tauri::command]
fn inspect_point(
    state: State<'_, AppState>,
    lat: f32,
    lon: f32,
) -> Result<PointInspection, String> {
    let store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    let grid = store
        .current
        .as_ref()
        .ok_or_else(|| "Nenhum planeta gerado ainda".to_string())?;
    Ok(planet::inspect_point(grid, lat, lon))
}

#[tauri::command]
fn export_layer_png(
    state: State<'_, AppState>,
    layer: MapLayer,
    file_path: String,
) -> Result<String, String> {
    let (rgba, width, height) = {
        let store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
        let grid = store
            .current
            .as_ref()
            .ok_or_else(|| "Nenhum planeta gerado ainda".to_string())?;
        (
            renderer::render_layer_rgba(grid, layer),
            grid.width,
            grid.height,
        )
    };
    let png_bytes = renderer::encode_png(&rgba, width, height);
    std::fs::write(&file_path, png_bytes).map_err(|e| format!("Falha ao salvar PNG: {e}"))?;
    Ok(file_path)
}

#[tauri::command]
fn get_history(state: State<'_, AppState>) -> Result<Vec<HistorySummary>, String> {
    let store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    Ok(store
        .history
        .iter()
        .map(|h| HistorySummary {
            id: h.id,
            name: h.stats.name.clone(),
            seed: h.stats.seed,
            class_label: h.stats.class_label.clone(),
            habitable: h.stats.habitable,
            water_coverage_pct: h.stats.water_coverage_pct,
            mean_temp_c: h.stats.mean_temp_c,
            esi: h.stats.esi,
            thumbnail_b64: h.thumbnail_b64.clone(),
            config: h.config.clone(),
        })
        .collect())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let store = PlanetStore {
        current: None,
        history: Vec::new(),
        next_id: 1,
    };
    tauri::Builder::default()
        .manage(AppState(Mutex::new(store)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            generate_planet,
            get_layer_rgba,
            get_aux_texture_rgba,
            get_region_tile_rgba,
            inspect_point,
            export_layer_png,
            get_history,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PlanetGen");
}
