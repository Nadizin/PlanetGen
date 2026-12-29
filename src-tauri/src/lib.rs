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
    export_buf: Option<(u32, u32, Vec<u8>)>,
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

    // Avoid duplicating exact same full configuration back-to-back at the top
    let out_json = serde_json::to_string(&out_config).unwrap_or_default();
    let already_exists = store.history.iter().any(|h| {
        serde_json::to_string(&h.config).unwrap_or_default() == out_json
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
        "phys_a" => renderer::render_phys_a_rgba(grid),
        "phys_b" => renderer::render_phys_b_rgba(grid),
        "life_frequency" => renderer::render_life_frequency_rgba(grid),
        "city_lights" => renderer::render_city_lights_rgba(grid),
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

fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.len() % 4 != 0 {
        return Err("Base64 inválido".to_string());
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks(4) {
        let a = val(chunk[0]).ok_or_else(|| "Caractere Base64 inválido".to_string())?;
        let b = val(chunk[1]).ok_or_else(|| "Caractere Base64 inválido".to_string())?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or_else(|| "Caractere Base64 inválido".to_string())?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or_else(|| "Caractere Base64 inválido".to_string())?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

#[tauri::command]
fn save_binary_file_b64(file_path: String, data_b64: String) -> Result<String, String> {
    let bytes = base64_decode(&data_b64)?;
    std::fs::write(&file_path, bytes).map_err(|e| format!("Falha ao salvar imagem: {e}"))?;
    Ok(file_path)
}

#[tauri::command]
fn export_tiled_start(
    state: State<'_, AppState>,
    width: u32,
    height: u32,
) -> Result<(), String> {
    if width == 0 || height == 0 || width > 16384 || height > 8192 {
        return Err(format!("Dimensões inválidas para exportação: {width}x{height}"));
    }
    let total = (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "Overflow ao alocar buffer de exportação".to_string())?;
    let mut store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    store.export_buf = Some((width, height, vec![0u8; total]));
    Ok(())
}

#[tauri::command]
fn export_tiled_chunk(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let parse_hdr = |name: &str| -> Result<u32, String> {
        request
            .headers()
            .get(name)
            .ok_or_else(|| format!("Header ausente: {name}"))?
            .to_str()
            .map_err(|_| format!("Header inválido: {name}"))?
            .parse::<u32>()
            .map_err(|_| format!("Valor numérico inválido em {name}"))
    };
    let tx = parse_hdr("x-tile-x")? as usize;
    let ty = parse_hdr("x-tile-y")? as usize;
    let tw = parse_hdr("x-tile-w")? as usize;
    let th = parse_hdr("x-tile-h")? as usize;

    let raw = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.as_slice(),
        _ => return Err("Corpo binário esperado em export_tiled_chunk".to_string()),
    };
    if raw.len() != tw * th * 4 {
        return Err(format!(
            "Tamanho de bloco inesperado: {} (esperado {})",
            raw.len(),
            tw * th * 4
        ));
    }

    let mut store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
    let (bw, bh, buf) = store
        .export_buf
        .as_mut()
        .ok_or_else(|| "Buffer de exportação não inicializado".to_string())?;
    let bw = *bw as usize;
    let bh = *bh as usize;
    if tx + tw > bw || ty + th > bh {
        return Err("Bloco fora dos limites do buffer de exportação".to_string());
    }
    let row_bytes = tw * 4;
    for r in 0..th {
        let src_off = r * row_bytes;
        let dst_off = ((ty + r) * bw + tx) * 4;
        buf[dst_off..dst_off + row_bytes].copy_from_slice(&raw[src_off..src_off + row_bytes]);
    }
    Ok(())
}

#[tauri::command]
fn export_tiled_finish(
    state: State<'_, AppState>,
    file_path: String,
    format: String,
) -> Result<String, String> {
    let (w, h, data) = {
        let mut store = state.0.lock().map_err(|_| "Estado bloqueado".to_string())?;
        store
            .export_buf
            .take()
            .ok_or_else(|| "Buffer de exportação não encontrado".to_string())?
    };

    let rgba = image::RgbaImage::from_raw(w, h, data)
        .ok_or_else(|| "Falha ao montar imagem final".to_string())?;
    let mut out_bytes = Vec::new();
    match format.as_str() {
        "png" => {
            rgba.write_to(&mut std::io::Cursor::new(&mut out_bytes), image::ImageFormat::Png)
                .map_err(|e| format!("Falha ao codificar PNG: {e}"))?;
        }
        "jpeg" | "jpg" => {
            let rgb = image::DynamicImage::ImageRgba8(rgba).to_rgb8();
            let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out_bytes, 92);
            enc.encode(rgb.as_raw(), w, h, image::ExtendedColorType::Rgb8)
                .map_err(|e| format!("Falha ao codificar JPEG: {e}"))?;
        }
        "webp" => {
            rgba.write_to(&mut std::io::Cursor::new(&mut out_bytes), image::ImageFormat::WebP)
                .map_err(|e| format!("Falha ao codificar WebP: {e}"))?;
        }
        other => return Err(format!("Formato não suportado: {other}")),
    }

    std::fs::write(&file_path, out_bytes).map_err(|e| format!("Falha ao salvar imagem: {e}"))?;
    Ok(file_path)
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
        export_buf: None,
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
            save_binary_file_b64,
            export_tiled_start,
            export_tiled_chunk,
            export_tiled_finish,
            get_history,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PlanetGen");
}
