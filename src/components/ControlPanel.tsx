import React, { useState } from 'react';
import { Sliders, Images, Dices, RefreshCw, Layers } from 'lucide-react';
import {
  PLANET_CLASS_OPTIONS,
  type GenerationConfig,
  type HistorySummary,
  type PlanetClass,
  type PlanetPreset,
} from '../lib/types';

interface ControlPanelProps {
  config: GenerationConfig;
  history: HistorySummary[];
  generating: boolean;
  activeSeed: number | null;
  onChangeConfig: (c: GenerationConfig) => void;
  onGenerate: (c?: GenerationConfig) => void;
  onBatchGenerate: () => void;
  onSelectHistory: (item: HistorySummary) => void;
}

function presetToValue(p: PlanetPreset): string {
  if (p.mode === 'fixed') return `fixed:${p.class}`;
  return p.mode;
}

function valueToPreset(v: string): PlanetPreset {
  if (v === 'random_mix') return { mode: 'random_mix' };
  if (v === 'random_habitable') return { mode: 'random_habitable' };
  const cls = v.replace('fixed:', '') as PlanetClass;
  return { mode: 'fixed', class: cls };
}

export const ControlPanel: React.FC<ControlPanelProps> = ({
  config,
  history,
  generating,
  activeSeed,
  onChangeConfig,
  onGenerate,
  onBatchGenerate,
  onSelectHistory,
}) => {
  const [tab, setTab] = useState<'config' | 'gallery'>('config');

  const update = <K extends keyof GenerationConfig>(key: K, value: GenerationConfig[K]) => {
    onChangeConfig({ ...config, [key]: value });
  };

  const randomSeed = () => {
    const next = Math.floor(Math.random() * 9_000_000_000) + 1;
    onChangeConfig({ ...config, seed: next });
  };

  return (
    <aside className="w-72 shrink-0 bg-[#15191e] border-r border-[#2a313b] flex flex-col min-h-0">
      {/* Tabs */}
      <div className="grid grid-cols-2 border-b border-[#2a313b] shrink-0">
        <button
          onClick={() => setTab('config')}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
            tab === 'config'
              ? 'border-[#4f8cc9] text-[#e6ebf1] bg-[#1c2128]/50'
              : 'border-transparent text-[#95a0ae] hover:text-[#e6ebf1]'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          Configurações
        </button>
        <button
          onClick={() => setTab('gallery')}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
            tab === 'gallery'
              ? 'border-[#4f8cc9] text-[#e6ebf1] bg-[#1c2128]/50'
              : 'border-transparent text-[#95a0ae] hover:text-[#e6ebf1]'
          }`}
        >
          <Images className="w-3.5 h-3.5" />
          Galeria ({history.length})
        </button>
      </div>

      {tab === 'config' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* Tipo de Planeta */}
          <div>
            <label className="block text-xs font-medium text-[#b6c0cc] mb-1.5">
              Tipo de planeta
            </label>
            <select
              value={presetToValue(config.preset)}
              onChange={(e) => update('preset', valueToPreset(e.target.value))}
              className="w-full bg-[#0f1215] border border-[#2a313b] rounded px-2.5 py-1.5 text-xs text-[#e6ebf1]"
            >
              <optgroup label="Aleatório Ponderado">
                <option value="random_mix">Mix Aleatório (75% Habitáveis)</option>
                <option value="random_habitable">Apenas Habitáveis / Terraformados</option>
              </optgroup>
              <optgroup label="Habitáveis / Terraformados">
                {PLANET_CLASS_OPTIONS.filter((o) => o.habitable).map((o) => (
                  <option key={o.value} value={`fixed:${o.value}`}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Inabitados / Exóticos">
                {PLANET_CLASS_OPTIONS.filter((o) => !o.habitable).map((o) => (
                  <option key={o.value} value={`fixed:${o.value}`}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {/* Seed */}
          <div>
            <label className="block text-xs font-medium text-[#b6c0cc] mb-1.5">
              Seed determinística
            </label>
            <div className="flex gap-1.5">
              <input
                type="number"
                value={config.seed}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  update('seed', Number.isFinite(val) && val >= 0 ? val : 0);
                }}
                className="flex-1 min-w-0 bg-[#0f1215] border border-[#2a313b] rounded px-2.5 py-1.5 text-xs text-[#e6ebf1] font-mono-data"
              />
              <button
                onClick={randomSeed}
                className="px-2.5 py-1.5 rounded bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] transition-colors"
                title="Sortear seed"
                aria-label="Sortear nova seed"
              >
                <Dices className="w-4 h-4 text-[#95a0ae]" />
              </button>
            </div>
          </div>

          {/* Resolução */}
          <div>
            <label className="block text-xs font-medium text-[#b6c0cc] mb-1.5">
              Resolução base do mapa
            </label>
            <div className="grid grid-cols-3 gap-1">
              {[
                { w: 768, label: '768×384' },
                { w: 1024, label: '1024×512' },
                { w: 1536, label: '1536×768' },
              ].map((opt) => (
                <button
                  key={opt.w}
                  onClick={() => update('width', opt.w)}
                  className={`py-1 rounded-sm text-[11px] font-mono-data border transition-colors ${
                    config.width === opt.w
                      ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1] font-medium'
                      : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#6c7785] mt-1">
              Aumenta automaticamente ao aproximar o zoom.
            </p>
          </div>

          {/* Sliders de Terraformação & Geologia */}
          <div className="pt-3 border-t border-[#2a313b] space-y-3">
            <div className="text-xs font-medium text-[#b6c0cc]">
              Parâmetros de simulação
            </div>

            <label className="block">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#95a0ae]">Nível da água</span>
                <span className="font-mono-data text-[#e6ebf1]">
                  {config.seaLevelOffset >= 0 ? '+' : ''}
                  {Math.round(config.seaLevelOffset * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={-0.3}
                max={0.25}
                step={0.01}
                value={config.seaLevelOffset}
                onChange={(e) => update('seaLevelOffset', Number(e.target.value))}
                className="planet-slider"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#95a0ae]">Temperatura global</span>
                <span className="font-mono-data text-[#e6ebf1]">
                  {config.temperatureOffsetC >= 0 ? '+' : ''}
                  {config.temperatureOffsetC.toFixed(0)} °C
                </span>
              </div>
              <input
                type="range"
                min={-35}
                max={35}
                step={1}
                value={config.temperatureOffsetC}
                onChange={(e) => update('temperatureOffsetC', Number(e.target.value))}
                className="planet-slider"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#95a0ae]">Placas tectônicas</span>
                <span className="font-mono-data text-[#e6ebf1]">{config.tectonicPlates}</span>
              </div>
              <input
                type="range"
                min={6}
                max={24}
                step={1}
                value={config.tectonicPlates}
                onChange={(e) => update('tectonicPlates', Number(e.target.value))}
                className="planet-slider"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#95a0ae]">Rugosidade do terreno</span>
                <span className="font-mono-data text-[#e6ebf1]">{config.roughness.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.55}
                max={1.7}
                step={0.05}
                value={config.roughness}
                onChange={(e) => update('roughness', Number(e.target.value))}
                className="planet-slider"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#95a0ae]">Umidade / chuvas</span>
                <span className="font-mono-data text-[#e6ebf1]">
                  {Math.round(config.moistureMultiplier * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.35}
                max={1.75}
                step={0.05}
                value={config.moistureMultiplier}
                onChange={(e) => update('moistureMultiplier', Number(e.target.value))}
                className="planet-slider"
              />
            </label>

            <label className="flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enableTerritories}
                onChange={(e) => update('enableTerritories', e.target.checked)}
                className="rounded-sm border-[#2a313b] bg-[#0f1215] accent-[#4f8cc9]"
              />
              <span className="text-xs text-[#e6ebf1]">
                Gerar territórios e nomes
              </span>
            </label>

            <label className={`block ${config.enableTerritories ? '' : 'opacity-45'}`}>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#95a0ae]">Territórios</span>
                <span className="font-mono-data text-[#e6ebf1]">{config.territoryCount}</span>
              </div>
              <input
                type="range"
                min={4}
                max={24}
                step={1}
                disabled={!config.enableTerritories}
                value={config.territoryCount}
                onChange={(e) => update('territoryCount', Number(e.target.value))}
                className="planet-slider"
              />
            </label>

            <label className={`flex items-center gap-2 pt-1 cursor-pointer ${config.enableTerritories ? '' : 'opacity-45'}`}>
              <input
                type="checkbox"
                disabled={!config.enableTerritories}
                checked={config.forceTerritories}
                onChange={(e) => update('forceTerritories', e.target.checked)}
                className="rounded-sm border-[#2a313b] bg-[#0f1215] accent-[#4f8cc9]"
              />
              <span className="text-xs text-[#95a0ae]">
                Permitir territórios em mundos inabitados
              </span>
            </label>
          </div>

          {/* Action Buttons */}
          <div className="pt-2 space-y-2">
            <button
              onClick={() => onGenerate(config)}
              disabled={generating}
              className="w-full flex items-center justify-center gap-2 py-2 rounded bg-[#4f8cc9] hover:bg-[#629dd6] text-[#0b1118] font-semibold text-xs transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              {generating ? 'Gerando planeta...' : 'Gerar Planeta'}
            </button>
            <button
              onClick={onBatchGenerate}
              disabled={generating}
              className="w-full flex items-center justify-center gap-2 py-1.5 rounded bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] font-medium text-xs transition-colors disabled:opacity-50"
            >
              <Layers className="w-3.5 h-3.5 text-[#95a0ae]" />
              Gerar 4 Planetas na Galeria
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {history.length === 0 ? (
            <div className="text-center text-xs text-[#6c7785] py-8 px-4">
              Nenhum planeta salvo na sessão ainda. Gere alguns mundos para comparar aqui.
            </div>
          ) : (
            history.map((item) => {
              const isActive = activeSeed === item.seed;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectHistory(item)}
                  className={`w-full text-left rounded overflow-hidden border transition-colors ${
                    isActive
                      ? 'border-[#4f8cc9] bg-[#1c2128]'
                      : 'border-[#2a313b] bg-[#0f1215] hover:border-[#4b5563]'
                  }`}
                >
                  <div className="relative h-20 w-full bg-[#0f1215]">
                    <img
                      src={item.thumbnailB64}
                      alt={item.name}
                      className="h-full w-full object-cover"
                    />
                    <span
                      className={`absolute top-1.5 right-1.5 text-[10px] font-mono-data font-medium px-1.5 py-0.5 rounded-sm ${
                        item.habitable
                          ? 'bg-[#0f1215]/90 text-[#7fd1a8] border border-[#4a9d74]/50'
                          : 'bg-[#0f1215]/90 text-[#e0b277] border border-[#c78d46]/50'
                      }`}
                    >
                      ESI {item.esi.toFixed(2)}
                    </span>
                  </div>
                  <div className="p-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium text-[#e6ebf1] truncate">
                        {item.name}
                      </span>
                      <span className="text-[10px] text-[#6c7785] font-mono-data">#{item.seed}</span>
                    </div>
                    <div className="text-[11px] text-[#95a0ae] truncate mt-0.5">
                      {item.classLabel}
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-[#95a0ae] mt-1 font-mono-data">
                      <span>Água {item.waterCoveragePct.toFixed(0)}%</span>
                      <span>Temp {item.meanTempC.toFixed(1)} °C</span>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
};
