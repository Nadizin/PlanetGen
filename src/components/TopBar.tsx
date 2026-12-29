import React from 'react';
import {
  Globe2,
  Map as MapIcon,
  Dices,
  Cloud,
  Grid,
  Tag,
  Wind,
  Download,
  Copy,
  Check,
  PanelLeft,
  PanelRight,
  Compass,
  Settings,
} from 'lucide-react';
import {
  MAP_LAYERS,
  PROJECTIONS,
  type MapLayer,
  type PlanetStats,
  type ProjectionType,
  type TerritoryViewMode,
  type ViewMode,
} from '../lib/types';
import type { SatelliteStyle } from '../lib/preferences';

interface TopBarProps {
  stats: PlanetStats | null;
  seed: number;
  viewMode: ViewMode;
  projection: ProjectionType;
  layer: MapLayer;
  territoryViewMode: TerritoryViewMode;
  satelliteStyle: SatelliteStyle;
  showClouds: boolean;
  showGrid: boolean;
  showLabels: boolean;
  showWind: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  generating: boolean;
  onChangeViewMode: (m: ViewMode) => void;
  onChangeProjection: (p: ProjectionType) => void;
  onChangeLayer: (l: MapLayer) => void;
  onChangeTerritoryViewMode: (m: TerritoryViewMode) => void;
  onChangeSatelliteStyle: (s: SatelliteStyle) => void;
  onToggleClouds: () => void;
  onToggleGrid: () => void;
  onToggleLabels: () => void;
  onToggleWind: () => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onRandomize: () => void;
  onExportPng: () => void;
  onOpenSettings: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  stats,
  seed,
  viewMode,
  projection,
  layer,
  territoryViewMode,
  satelliteStyle,
  showClouds,
  showGrid,
  showLabels,
  showWind,
  leftOpen,
  rightOpen,
  generating,
  onChangeViewMode,
  onChangeProjection,
  onChangeLayer,
  onChangeTerritoryViewMode,
  onChangeSatelliteStyle,
  onToggleClouds,
  onToggleGrid,
  onToggleLabels,
  onToggleWind,
  onToggleLeft,
  onToggleRight,
  onRandomize,
  onExportPng,
  onOpenSettings,
}) => {
  const [copied, setCopied] = React.useState(false);

  const handleCopySeed = () => {
    navigator.clipboard?.writeText(String(seed));
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <header className="shrink-0 bg-[#15191e] border-b border-[#2a313b] z-20">
      {/* Row 1: Branding, Active Planet, View Switcher, Utility Actions */}
      <div className="flex items-center justify-between gap-3 px-3 h-11">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={onToggleLeft}
            className={`p-1.5 rounded border transition-colors ${
              leftOpen
                ? 'bg-[#1c2128] border-[#4f8cc9]/60 text-[#e6ebf1]'
                : 'border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1] hover:bg-[#1c2128]'
            }`}
            title="Painel de Configurações e Galeria"
            aria-label="Alternar painel de configurações"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <div className="w-6 h-6 rounded border border-[#2a313b] bg-[#1c2128] flex items-center justify-center">
              <Compass className="w-3.5 h-3.5 text-[#4f8cc9]" />
            </div>
            <span className="font-semibold text-sm tracking-tight text-[#e6ebf1]">PlanetGen</span>
          </div>

          {stats && (
            <div className="hidden md:flex items-center gap-2 pl-2.5 ml-1 border-l border-[#2a313b] min-w-0">
              <span className="text-xs font-medium text-[#e6ebf1] truncate">{stats.name}</span>
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded border shrink-0 ${
                  stats.habitable
                    ? 'bg-[#4a9d74]/12 text-[#7fd1a8] border-[#4a9d74]/35'
                    : 'bg-[#c78d46]/12 text-[#e0b277] border-[#c78d46]/35'
                }`}
              >
                {stats.classLabel}
              </span>
              <button
                onClick={handleCopySeed}
                className="flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-[#0f1215] border border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1] hover:border-[#4f8cc9]/60 transition-colors font-mono-data shrink-0"
                title="Copiar seed"
              >
                <span>#{seed}</span>
                {copied ? (
                  <Check className="w-3 h-3 text-[#4a9d74]" />
                ) : (
                  <Copy className="w-3 h-3 text-[#6c7785]" />
                )}
              </button>
            </div>
          )}
        </div>

        {/* Center View Mode Switcher */}
        <div className="flex items-center bg-[#0f1215] border border-[#2a313b] rounded p-0.5 shrink-0">
          <button
            onClick={() => onChangeViewMode('2d')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-xs font-medium transition-colors ${
              viewMode === '2d'
                ? 'bg-[#4f8cc9] text-[#0b1118]'
                : 'text-[#95a0ae] hover:text-[#e6ebf1]'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            Mapa 2D
          </button>
          <button
            onClick={() => onChangeViewMode('3d')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-xs font-medium transition-colors ${
              viewMode === '3d'
                ? 'bg-[#4f8cc9] text-[#0b1118]'
                : 'text-[#95a0ae] hover:text-[#e6ebf1]'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            Planeta 3D
          </button>
        </div>

        {/* Right Quick Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={onRandomize}
            disabled={generating}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] transition-colors disabled:opacity-50"
            title="Gerar novo planeta aleatório (G)"
          >
            <Dices className="w-3.5 h-3.5 text-[#95a0ae]" />
            <span className="hidden sm:inline">Novo Planeta</span>
          </button>
          <button
            onClick={onExportPng}
            disabled={!stats}
            className="p-1.5 rounded border border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1] hover:bg-[#1c2128] transition-colors disabled:opacity-40"
            title="Exportar mapa (escolher opções, estilo e resolução)"
            aria-label="Exportar mapa"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            onClick={onOpenSettings}
            className="p-1.5 rounded border border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1] hover:bg-[#1c2128] transition-colors"
            title="Configurações do programa"
            aria-label="Abrir configurações do programa"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            onClick={onToggleRight}
            className={`p-1.5 rounded border transition-colors ${
              rightOpen
                ? 'bg-[#1c2128] border-[#4f8cc9]/60 text-[#e6ebf1]'
                : 'border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1] hover:bg-[#1c2128]'
            }`}
            title="Painel de Dados Planetários"
            aria-label="Alternar painel de dados planetários"
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Row 2: Map Layer Controls + Projection + Overlay Toggles */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-t border-[#2a313b] bg-[#12161a] overflow-x-auto">
        <div className="flex items-center gap-1 shrink-0">
          {MAP_LAYERS.map((l) => {
            const active = layer === l.id;
            return (
              <button
                key={l.id}
                onClick={() => onChangeLayer(l.id)}
                title={`${l.label} (${l.key})`}
                className={`px-2 py-0.5 rounded-sm text-xs font-medium transition-colors border ${
                  active
                    ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1]'
                    : 'border-transparent text-[#95a0ae] hover:text-[#e6ebf1] hover:bg-[#1c2128]/70'
                }`}
              >
                <span className="text-[10px] font-mono-data text-[#6c7785] mr-1">{l.key}</span>
                {l.shortLabel}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {layer === 'satellite' && (
            <div
              className="flex items-center bg-[#0f1215] border border-[#2a313b] rounded-sm p-0.5"
              role="group"
              aria-label="Estilo da camada Satélite"
            >
              <button
                onClick={() => onChangeSatelliteStyle('realistic')}
                className={`px-1.5 py-0.5 rounded-[2px] text-[11px] font-medium transition-colors ${
                  satelliteStyle === 'realistic'
                    ? 'bg-[#1c2128] text-[#e6ebf1] border border-[#4f8cc9]/60'
                    : 'text-[#6c7785] hover:text-[#95a0ae] border border-transparent'
                }`}
                title="Novo Satélite com atlas PBR real na GPU"
              >
                PBR
              </button>
              <button
                onClick={() => onChangeSatelliteStyle('classic')}
                className={`px-1.5 py-0.5 rounded-[2px] text-[11px] font-medium transition-colors ${
                  satelliteStyle === 'classic'
                    ? 'bg-[#1c2128] text-[#e6ebf1] border border-[#4f8cc9]/60'
                    : 'text-[#6c7785] hover:text-[#95a0ae] border border-transparent'
                }`}
                title="Satélite clássico (visualização anterior)"
              >
                Clássico
              </button>
            </div>
          )}

          {layer === 'territories' && (
            <div
              className="flex items-center bg-[#0f1215] border border-[#2a313b] rounded-sm p-0.5"
              role="group"
              aria-label="Modo da camada Territórios"
            >
              <button
                onClick={() => onChangeTerritoryViewMode('political')}
                className={`px-1.5 py-0.5 rounded-[2px] text-[11px] font-medium transition-colors ${
                  territoryViewMode === 'political'
                    ? 'bg-[#1c2128] text-[#e6ebf1] border border-[#4f8cc9]/60'
                    : 'text-[#6c7785] hover:text-[#95a0ae] border border-transparent'
                }`}
                title="Mapa político com fronteiras naturais e artificiais"
              >
                Político
              </button>
              <button
                onClick={() => onChangeTerritoryViewMode('life_frequency')}
                className={`px-1.5 py-0.5 rounded-[2px] text-[11px] font-medium transition-colors ${
                  territoryViewMode === 'life_frequency'
                    ? 'bg-[#1c2128] text-[#e6ebf1] border border-[#4f8cc9]/60'
                    : 'text-[#6c7785] hover:text-[#95a0ae] border border-transparent'
                }`}
                title="Mapa de frequência da vida e densidade populacional"
              >
                Vida
              </button>
            </div>
          )}

          {viewMode === '2d' && (
            <select
              value={projection}
              onChange={(e) => onChangeProjection(e.target.value as ProjectionType)}
              className="bg-[#0f1215] border border-[#2a313b] rounded-sm px-2 py-0.5 text-xs text-[#e6ebf1]"
              title="Projeção Cartográfica 2D"
              aria-label="Projeção Cartográfica 2D"
            >
              {PROJECTIONS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          )}

          <button
            onClick={onToggleClouds}
            className={`flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs border transition-colors ${
              showClouds
                ? 'bg-[#1c2128] border-[#4f8cc9]/60 text-[#e6ebf1]'
                : 'border-transparent text-[#6c7785] hover:text-[#95a0ae]'
            }`}
            title="Mostrar ou ocultar nuvens"
          >
            <Cloud className="w-3.5 h-3.5" />
            Nuvens
          </button>

          {viewMode === '2d' && layer === 'water' && (
            <button
              onClick={onToggleWind}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs border transition-colors ${
                showWind
                  ? 'bg-[#1c2128] border-[#4f8cc9]/60 text-[#e6ebf1]'
                  : 'border-transparent text-[#6c7785] hover:text-[#95a0ae]'
              }`}
              title="Mostrar ou ocultar setas de direção do vento e chuva"
            >
              <Wind className="w-3.5 h-3.5" />
              Ventos
            </button>
          )}

          {viewMode === '2d' && (
            <>
              <button
                onClick={onToggleGrid}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs border transition-colors ${
                  showGrid
                    ? 'bg-[#1c2128] border-[#4f8cc9]/60 text-[#e6ebf1]'
                    : 'border-transparent text-[#6c7785] hover:text-[#95a0ae]'
                }`}
                title="Grade de latitude e longitude"
              >
                <Grid className="w-3.5 h-3.5" />
                Grade
              </button>
              <button
                onClick={onToggleLabels}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs border transition-colors ${
                  showLabels
                    ? 'bg-[#1c2128] border-[#4f8cc9]/60 text-[#e6ebf1]'
                    : 'border-transparent text-[#6c7785] hover:text-[#95a0ae]'
                }`}
                title="Mostrar ou ocultar nomes de territórios, capitais e cidades"
              >
                <Tag className="w-3.5 h-3.5" />
                Nomes/Territórios
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
};
