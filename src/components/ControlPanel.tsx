import React, { useState } from 'react';
import {
  Sliders,
  Images,
  Dices,
  RefreshCw,
  Layers,
  ChevronDown,
  ChevronRight,
  Globe2,
  Sun,
  Wind,
  Orbit,
} from 'lucide-react';
import {
  EARTH_ATMOSPHERE,
  EARTH_PHYSICS,
  PLANET_CLASS_OPTIONS,
  STAR_PRESETS,
  SUN_STAR,
  makeEarthPresetConfig,
  type CustomAtmosphereConfig,
  type CustomPhysicsConfig,
  type CustomStarConfig,
  type GenerationConfig,
  type HistorySummary,
  type PlanetClass,
  type PlanetPreset,
} from '../lib/types';

interface ControlPanelProps {
  config: GenerationConfig;
  history: HistorySummary[];
  generating: boolean;
  isDirty: boolean;
  autoApply: boolean;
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
  isDirty,
  autoApply,
  activeSeed,
  onChangeConfig,
  onGenerate,
  onBatchGenerate,
  onSelectHistory,
}) => {
  const [tab, setTab] = useState<'config' | 'gallery'>('config');
  const [openStar, setOpenStar] = useState(false);
  const [openPhysics, setOpenPhysics] = useState(false);
  const [openAtmos, setOpenAtmos] = useState(false);

  const update = <K extends keyof GenerationConfig>(key: K, value: GenerationConfig[K]) => {
    onChangeConfig({ ...config, [key]: value });
  };

  const randomSeed = () => {
    const next = Math.floor(Math.random() * 9_000_000_000) + 1;
    onChangeConfig({ ...config, seed: next });
  };

  const applyEarthPreset = () => {
    const earthCfg = makeEarthPresetConfig(config.seed, config);
    onChangeConfig(earthCfg);
    setOpenStar(true);
    setOpenPhysics(true);
    setOpenAtmos(true);
    onGenerate(earthCfg);
  };

  const star = config.customStar ?? SUN_STAR;
  const physics = config.customPhysics ?? EARTH_PHYSICS;
  const atmos = config.customAtmosphere ?? EARTH_ATMOSPHERE;

  const updateStar = (patch: Partial<CustomStarConfig>) => {
    update('customStar', { ...star, ...patch });
  };
  const updatePhysics = (patch: Partial<CustomPhysicsConfig>) => {
    update('customPhysics', { ...physics, ...patch });
  };
  const updateAtmos = (patch: Partial<CustomAtmosphereConfig>) => {
    update('customAtmosphere', { ...atmos, ...patch });
  };

  // Live derived astronomical preview
  const starLum = Math.pow(star.radiusSolar, 2) * Math.pow(star.tempK / 5778, 4);
  const hzIn = Math.sqrt(Math.max(0.01, starLum / 1.1));
  const hzOut = Math.sqrt(Math.max(0.02, starLum / 0.53));
  const densityE = physics.densityGCm3 / 5.514;
  const massE = densityE * Math.pow(physics.radiusEarth, 3);
  const gravG = massE / Math.pow(physics.radiusEarth, 2);
  const orbitDays = 365.256 * Math.sqrt(Math.pow(physics.orbitalDistanceAu, 3) / Math.max(0.05, star.massSolar));
  const gasSum =
    atmos.n2Pct + atmos.o2Pct + atmos.co2Pct + atmos.arPct + atmos.ch4Pct + atmos.so2Pct;

  return (
    <aside className="w-76 shrink-0 bg-[#15191e] border-r border-[#2a313b] flex flex-col min-h-0">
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
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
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

            <button
              onClick={applyEarthPreset}
              disabled={generating}
              className="mt-2 w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-[#1c2128] hover:bg-[#252c36] border border-[#4a9d74]/45 text-xs font-medium text-[#c5ebd7] transition-colors disabled:opacity-50"
              title="Carrega parâmetros reais da Terra e do Sol e gera o mapa"
            >
              <Globe2 className="w-3.5 h-3.5 text-[#4a9d74]" />
              Preset Terra + Sol (reais)
            </button>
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
          </div>

          {/* Sliders principais */}
          <div className="pt-3 border-t border-[#2a313b] space-y-2.5">
            <div className="text-xs font-medium text-[#b6c0cc]">Terreno e clima</div>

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
                <span className="text-[#95a0ae]">Ajuste de temperatura</span>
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
                <span className="text-[#95a0ae]">Hotspots vulcânicos</span>
                <span className="font-mono-data text-[#e6ebf1]">{config.hotspotCount}</span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={1}
                value={config.hotspotCount}
                onChange={(e) => update('hotspotCount', Number(e.target.value))}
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
              <span className="text-xs text-[#e6ebf1]">Gerar territórios e nomes</span>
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

            <label
              className={`flex items-center gap-2 cursor-pointer ${
                config.enableTerritories ? '' : 'opacity-45'
              }`}
            >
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

          {/* Accordion: Estrela Hospedeira */}
          <div className="border-t border-[#2a313b] pt-2">
            <button
              onClick={() => setOpenStar((v) => !v)}
              className="w-full flex items-center justify-between py-1 text-xs font-medium text-[#b6c0cc] hover:text-[#e6ebf1]"
            >
              <span className="flex items-center gap-1.5">
                <Sun className="w-3.5 h-3.5 text-[#c78d46]" />
                Estrela hospedeira
                {config.customStar && (
                  <span className="text-[10px] px-1 rounded-sm bg-[#4f8cc9]/20 text-[#9bc4ec]">
                    Ativo
                  </span>
                )}
              </span>
              {openStar ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {openStar && (
              <div className="mt-2 space-y-2.5 pl-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config.customStar)}
                    onChange={(e) =>
                      update('customStar', e.target.checked ? { ...SUN_STAR } : null)
                    }
                    className="rounded-sm border-[#2a313b] bg-[#0f1215] accent-[#4f8cc9]"
                  />
                  <span className="text-xs text-[#95a0ae]">Personalizar estrela</span>
                </label>

                <div className={`space-y-2.5 ${config.customStar ? '' : 'opacity-45 pointer-events-none'}`}>
                  <div className="grid grid-cols-5 gap-1">
                    {STAR_PRESETS.map((sp) => (
                      <button
                        key={sp.id}
                        onClick={() => update('customStar', { ...sp.config })}
                        className="py-1 rounded-sm text-[10px] bg-[#0f1215] hover:bg-[#1c2128] border border-[#2a313b] text-[#e6ebf1]"
                        title={sp.config.name}
                      >
                        {sp.id}
                      </button>
                    ))}
                  </div>

                  <label className="block">
                    <span className="block text-[11px] text-[#95a0ae] mb-1">Nome</span>
                    <input
                      type="text"
                      value={star.name}
                      onChange={(e) => updateStar({ name: e.target.value })}
                      className="w-full bg-[#0f1215] border border-[#2a313b] rounded px-2 py-1 text-xs text-[#e6ebf1]"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Massa</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {star.massSolar.toFixed(2)} M☉
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={2.5}
                      step={0.05}
                      value={star.massSolar}
                      onChange={(e) => updateStar({ massSolar: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Raio</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {star.radiusSolar.toFixed(2)} R☉
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={3.0}
                      step={0.05}
                      value={star.radiusSolar}
                      onChange={(e) => updateStar({ radiusSolar: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Temperatura</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {Math.round(star.tempK)} K
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2600}
                      max={10000}
                      step={50}
                      value={star.tempK}
                      onChange={(e) => updateStar({ tempK: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2 text-[10px] font-mono-data text-[#95a0ae] space-y-0.5">
                    <div>Luminosidade: {starLum.toFixed(2)} L☉</div>
                    <div>
                      Zona habitável: {hzIn.toFixed(2)} a {hzOut.toFixed(2)} UA
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Accordion: Física & Órbita */}
          <div className="border-t border-[#2a313b] pt-2">
            <button
              onClick={() => setOpenPhysics((v) => !v)}
              className="w-full flex items-center justify-between py-1 text-xs font-medium text-[#b6c0cc] hover:text-[#e6ebf1]"
            >
              <span className="flex items-center gap-1.5">
                <Orbit className="w-3.5 h-3.5 text-[#4f8cc9]" />
                Física e órbita
                {config.customPhysics && (
                  <span className="text-[10px] px-1 rounded-sm bg-[#4f8cc9]/20 text-[#9bc4ec]">
                    Ativo
                  </span>
                )}
              </span>
              {openPhysics ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {openPhysics && (
              <div className="mt-2 space-y-2.5 pl-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config.customPhysics)}
                    onChange={(e) =>
                      update('customPhysics', e.target.checked ? { ...EARTH_PHYSICS } : null)
                    }
                    className="rounded-sm border-[#2a313b] bg-[#0f1215] accent-[#4f8cc9]"
                  />
                  <span className="text-xs text-[#95a0ae]">Personalizar física e órbita</span>
                </label>

                <div className={`space-y-2.5 ${config.customPhysics ? '' : 'opacity-45 pointer-events-none'}`}>
                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Raio</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {physics.radiusEarth.toFixed(2)} R⊕
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={2.4}
                      step={0.02}
                      value={physics.radiusEarth}
                      onChange={(e) => updatePhysics({ radiusEarth: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Densidade</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {physics.densityGCm3.toFixed(2)} g/cm³
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2.5}
                      max={8.5}
                      step={0.05}
                      value={physics.densityGCm3}
                      onChange={(e) => updatePhysics({ densityGCm3: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Distância orbital</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {physics.orbitalDistanceAu.toFixed(2)} UA
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={5.0}
                      step={0.02}
                      value={physics.orbitalDistanceAu}
                      onChange={(e) => updatePhysics({ orbitalDistanceAu: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Duração do dia</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {physics.rotationPeriodHours.toFixed(1)} h
                      </span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={168}
                      step={0.5}
                      value={physics.rotationPeriodHours}
                      onChange={(e) =>
                        updatePhysics({ rotationPeriodHours: Number(e.target.value) })
                      }
                      className="planet-slider"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Inclinação axial</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {physics.axialTiltDeg.toFixed(1)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={0.5}
                      value={physics.axialTiltDeg}
                      onChange={(e) => updatePhysics({ axialTiltDeg: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Albedo</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {physics.albedo.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.06}
                      max={0.82}
                      step={0.01}
                      value={physics.albedo}
                      onChange={(e) => updatePhysics({ albedo: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2 text-[10px] font-mono-data text-[#95a0ae] space-y-0.5">
                    <div>Massa: {massE.toFixed(2)} M⊕ | Gravidade: {gravG.toFixed(2)} g</div>
                    <div>Período orbital: {Math.round(orbitDays)} dias</div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Accordion: Atmosfera */}
          <div className="border-t border-[#2a313b] pt-2">
            <button
              onClick={() => setOpenAtmos((v) => !v)}
              className="w-full flex items-center justify-between py-1 text-xs font-medium text-[#b6c0cc] hover:text-[#e6ebf1]"
            >
              <span className="flex items-center gap-1.5">
                <Wind className="w-3.5 h-3.5 text-[#4a9d74]" />
                Atmosfera
                {config.customAtmosphere && (
                  <span className="text-[10px] px-1 rounded-sm bg-[#4f8cc9]/20 text-[#9bc4ec]">
                    Ativo
                  </span>
                )}
              </span>
              {openAtmos ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {openAtmos && (
              <div className="mt-2 space-y-2.5 pl-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config.customAtmosphere)}
                    onChange={(e) =>
                      update('customAtmosphere', e.target.checked ? { ...EARTH_ATMOSPHERE } : null)
                    }
                    className="rounded-sm border-[#2a313b] bg-[#0f1215] accent-[#4f8cc9]"
                  />
                  <span className="text-xs text-[#95a0ae]">Personalizar atmosfera</span>
                </label>

                <div className={`space-y-2 ${config.customAtmosphere ? '' : 'opacity-45 pointer-events-none'}`}>
                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-[#95a0ae]">Pressão na superfície</span>
                      <span className="font-mono-data text-[#e6ebf1]">
                        {atmos.surfacePressureAtm.toFixed(2)} atm
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={20}
                      step={0.05}
                      value={atmos.surfacePressureAtm}
                      onChange={(e) => updateAtmos({ surfacePressureAtm: Number(e.target.value) })}
                      className="planet-slider"
                    />
                  </label>

                  {(
                    [
                      ['n2Pct', 'N₂ (Nitrogênio)', 100, 0.5],
                      ['o2Pct', 'O₂ (Oxigênio)', 100, 0.5],
                      ['co2Pct', 'CO₂ (Carbono)', 100, 0.04],
                      ['arPct', 'Ar (Argônio)', 20, 0.1],
                      ['ch4Pct', 'CH₄ (Metano)', 20, 0.1],
                      ['so2Pct', 'SO₂ (Enxofre)', 30, 0.2],
                    ] as const
                  ).map(([key, label, max, step]) => (
                    <label key={key} className="block">
                      <div className="flex justify-between text-[11px] mb-0.5">
                        <span className="text-[#95a0ae]">{label}</span>
                        <span className="font-mono-data text-[#e6ebf1]">
                          {atmos[key].toFixed(2)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={max}
                        step={step}
                        value={atmos[key]}
                        onChange={(e) => updateAtmos({ [key]: Number(e.target.value) })}
                        className="planet-slider"
                      />
                    </label>
                  ))}

                  <div className="text-[10px] font-mono-data text-[#95a0ae]">
                    Soma bruta: {gasSum.toFixed(2)}% (normalizada para 100%)
                  </div>
                </div>
              </div>
            )}
          </div>
          </div>

          {/* Sticky Action Footer */}
          <div className="shrink-0 border-t border-[#2a313b] bg-[#15191e] p-3 space-y-2">
            {autoApply ? (
              <div className="text-[11px] text-[#95a0ae]">Auto-aplicar ativo (300 ms)</div>
            ) : (
              isDirty && (
                <div className="text-[11px] text-[#9bc4ec]">Alterações pendentes</div>
              )
            )}
            <button
              onClick={() => onGenerate(config)}
              disabled={generating}
              className={`w-full flex items-center justify-center gap-2 py-2 rounded font-semibold text-xs transition-colors disabled:opacity-50 border ${
                !autoApply && isDirty
                  ? 'bg-[#5b9ad6] hover:bg-[#6ca8e2] border-[#8bc2f5]/50 text-[#091018]'
                  : 'bg-[#4f8cc9] hover:bg-[#629dd6] border-transparent text-[#0b1118]'
              }`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${generating ? 'animate-spin motion-reduce:animate-none' : ''}`}
              />
              {generating
                ? 'Gerando planeta...'
                : autoApply
                  ? 'Regenerar agora'
                  : isDirty
                    ? 'Aplicar alterações'
                    : 'Gerar Planeta'}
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
