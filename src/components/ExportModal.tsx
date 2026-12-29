import React, { useEffect, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import {
  MAP_LAYERS,
  PROJECTIONS,
  type MapLayer,
  type ProjectionType,
  type TerritoryViewMode,
} from '../lib/types';
import type { SatelliteStyle, TextureQuality } from '../lib/preferences';
import type { ExportFormat, ExportOptions, ExportResolution } from '../lib/exportMap';

interface ExportModalProps {
  open: boolean;
  defaultLayer: MapLayer;
  defaultTerritoryViewMode: TerritoryViewMode;
  defaultSatelliteStyle: SatelliteStyle;
  defaultProjection: ProjectionType;
  defaultClouds: boolean;
  defaultGrid: boolean;
  defaultLabels: boolean;
  defaultWind: boolean;
  defaultPostProcess: boolean;
  textureQuality: TextureQuality;
  exporting: boolean;
  onExport: (opts: ExportOptions) => void;
  onClose: () => void;
}

const RESOLUTIONS: { w: ExportResolution; label: string; hint: string }[] = [
  { w: 1024, label: '1024×512', hint: 'Leve' },
  { w: 2048, label: '2048×1024', hint: 'Padrão' },
  { w: 4096, label: '4096×2048', hint: 'Alta (4K)' },
  { w: 8192, label: '8192×4096', hint: 'Ultra (8K)' },
];

const FORMATS: { id: ExportFormat; label: string }[] = [
  { id: 'png', label: 'PNG' },
  { id: 'webp', label: 'WebP' },
  { id: 'jpeg', label: 'JPEG' },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  defaultLayer,
  defaultTerritoryViewMode,
  defaultSatelliteStyle,
  defaultProjection,
  defaultClouds,
  defaultGrid,
  defaultLabels,
  defaultWind,
  defaultPostProcess,
  textureQuality,
  exporting,
  onExport,
  onClose,
}) => {
  const [layer, setLayer] = useState<MapLayer>(defaultLayer);
  const [territoryViewMode, setTerritoryViewMode] = useState<TerritoryViewMode>(
    defaultTerritoryViewMode,
  );
  const [satelliteStyle, setSatelliteStyle] = useState<SatelliteStyle>(defaultSatelliteStyle);
  const [projection, setProjection] = useState<ProjectionType>(defaultProjection);
  const [width, setWidth] = useState<ExportResolution>(2048);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [includeClouds, setIncludeClouds] = useState(defaultClouds);
  const [includeGrid, setIncludeGrid] = useState(defaultGrid);
  const [includeLabels, setIncludeLabels] = useState(defaultLabels);
  const [includeWind, setIncludeWind] = useState(defaultWind);
  const [orbitalPostProcess, setOrbitalPostProcess] = useState(defaultPostProcess);

  useEffect(() => {
    if (!open) return;
    setLayer(defaultLayer);
    setTerritoryViewMode(defaultTerritoryViewMode);
    setSatelliteStyle(defaultSatelliteStyle);
    setProjection(defaultProjection);
    setIncludeClouds(defaultClouds);
    setIncludeGrid(defaultGrid);
    setIncludeLabels(defaultLabels);
    setIncludeWind(defaultWind);
    setOrbitalPostProcess(defaultPostProcess);
  }, [
    open,
    defaultLayer,
    defaultTerritoryViewMode,
    defaultSatelliteStyle,
    defaultProjection,
    defaultClouds,
    defaultGrid,
    defaultLabels,
    defaultWind,
    defaultPostProcess,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, exporting, onClose]);

  if (!open) return null;

  const cloudsSupported =
    layer !== 'infrared' && layer !== 'tectonics' && layer !== 'territories';
  const showPostOption = layer === 'satellite' && satelliteStyle === 'realistic';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-md bg-[#15191e] border border-[#2a313b] rounded shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a313b]">
          <h2 id="export-modal-title" className="text-sm font-semibold text-[#e6ebf1]">
            Exportar mapa
          </h2>
          <button
            onClick={onClose}
            disabled={exporting}
            className="p-1 rounded-sm text-[#95a0ae] hover:text-[#e6ebf1] hover:bg-[#1c2128] transition-colors disabled:opacity-40"
            aria-label="Fechar janela de exportação"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {/* Layer */}
          <div>
            <label className="block font-medium text-[#e6ebf1] mb-1">Camada</label>
            <select
              value={layer}
              onChange={(e) => setLayer(e.target.value as MapLayer)}
              className="w-full bg-[#0f1215] border border-[#2a313b] rounded px-2.5 py-1.5 text-xs text-[#e6ebf1]"
            >
              {MAP_LAYERS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          {/* Satellite Style */}
          {layer === 'satellite' && (
            <div>
              <div className="font-medium text-[#e6ebf1] mb-1">Visual do Satélite</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'realistic', label: 'Satélite PBR (Novo)', desc: 'Atlas CC0 na GPU' },
                    { id: 'classic', label: 'Satélite Clássico (Antigo)', desc: 'Visual anterior' },
                  ] as { id: SatelliteStyle; label: string; desc: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setSatelliteStyle(opt.id)}
                    className={`text-left px-2.5 py-2 rounded-sm border transition-colors ${
                      satelliteStyle === opt.id
                        ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1]'
                        : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
                    }`}
                  >
                    <div className="font-medium">{opt.label}</div>
                    <div className="text-[10px] text-[#6c7785] mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Territory submode */}
          {layer === 'territories' && (
            <div>
              <div className="font-medium text-[#e6ebf1] mb-1">Modo de Territórios</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'political', label: 'Político', desc: 'Fronteiras e nações' },
                    { id: 'life_frequency', label: 'Frequência da Vida', desc: 'Densidade e cidades' },
                  ] as { id: TerritoryViewMode; label: string; desc: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setTerritoryViewMode(opt.id)}
                    className={`text-left px-2.5 py-2 rounded-sm border transition-colors ${
                      territoryViewMode === opt.id
                        ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1]'
                        : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
                    }`}
                  >
                    <div className="font-medium">{opt.label}</div>
                    <div className="text-[10px] text-[#6c7785] mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Projection */}
          <div>
            <label className="block font-medium text-[#e6ebf1] mb-1">Projeção</label>
            <select
              value={projection}
              onChange={(e) => setProjection(e.target.value as ProjectionType)}
              className="w-full bg-[#0f1215] border border-[#2a313b] rounded px-2.5 py-1.5 text-xs text-[#e6ebf1]"
            >
              {PROJECTIONS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <div className="text-[10px] text-[#6c7785] mt-1">
              Equiretangular é indicada para usar como textura em outros programas 3D.
            </div>
          </div>

          {/* Resolution */}
          <div>
            <div className="font-medium text-[#e6ebf1] mb-1">Resolução</div>
            <div className="grid grid-cols-2 gap-1.5">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.w}
                  onClick={() => setWidth(r.w)}
                  className={`flex items-center justify-between px-2.5 py-1.5 rounded-sm border font-mono-data text-[11px] transition-colors ${
                    width === r.w
                      ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1]'
                      : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
                  }`}
                >
                  <span>{r.label}</span>
                  <span className="font-sans text-[10px] text-[#6c7785]">{r.hint}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Format */}
          <div>
            <div className="font-medium text-[#e6ebf1] mb-1">Formato</div>
            <div className="grid grid-cols-3 gap-1.5">
              {FORMATS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFormat(f.id)}
                  className={`py-1.5 rounded-sm border text-[11px] font-medium transition-colors ${
                    format === f.id
                      ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1]'
                      : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Overlays & effects */}
          <div className="pt-2.5 border-t border-[#2a313b] space-y-2">
            <div className="font-medium text-[#e6ebf1]">Elementos e efeitos</div>
            <label className={`flex items-center gap-2 cursor-pointer ${cloudsSupported ? '' : 'opacity-45'}`}>
              <input
                type="checkbox"
                disabled={!cloudsSupported}
                checked={cloudsSupported && includeClouds}
                onChange={(e) => setIncludeClouds(e.target.checked)}
                className="accent-[#4f8cc9]"
              />
              <span className="text-[#e6ebf1]">Incluir nuvens</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeGrid}
                onChange={(e) => setIncludeGrid(e.target.checked)}
                className="accent-[#4f8cc9]"
              />
              <span className="text-[#e6ebf1]">Incluir grade (lat/lon)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeLabels}
                onChange={(e) => setIncludeLabels(e.target.checked)}
                className="accent-[#4f8cc9]"
              />
              <span className="text-[#e6ebf1]">Incluir nomes, territórios e hotspots</span>
            </label>
            {layer === 'water' && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeWind}
                  onChange={(e) => setIncludeWind(e.target.checked)}
                  className="accent-[#4f8cc9]"
                />
                <span className="text-[#e6ebf1]">Incluir setas de direção do vento</span>
              </label>
            )}
            {showPostOption && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={orbitalPostProcess}
                  onChange={(e) => setOrbitalPostProcess(e.target.checked)}
                  className="accent-[#4f8cc9]"
                />
                <span className="text-[#e6ebf1]">Pós-processamento orbital (ACES e névoa)</span>
              </label>
            )}
          </div>
        </div>

        <div className="px-4 py-2.5 border-t border-[#2a313b] bg-[#12161a] flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono-data text-[#95a0ae]">
            {width}×{width / 2} | {format.toUpperCase()}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              disabled={exporting}
              className="px-3 py-1.5 rounded-sm bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] text-xs font-medium transition-colors disabled:opacity-40"
            >
              Cancelar
            </button>
            <button
              onClick={() =>
                onExport({
                  layer,
                  territoryViewMode,
                  satelliteStyle,
                  projection,
                  width,
                  format,
                  includeClouds: cloudsSupported && includeClouds,
                  includeGrid,
                  includeLabels,
                  includeWind: layer === 'water' && includeWind,
                  orbitalPostProcess,
                  textureQuality,
                })
              }
              disabled={exporting}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-[#4f8cc9] hover:bg-[#629dd6] text-[#0b1118] text-xs font-semibold transition-colors disabled:opacity-60"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {exporting ? 'Exportando...' : 'Exportar imagem'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
