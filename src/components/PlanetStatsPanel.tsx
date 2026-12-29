import React, { useState } from 'react';
import {
  Activity,
  Flag,
  Thermometer,
  Droplets,
  Compass,
  Sun,
  Mountain,
  Flame,
  Wind,
  Trees,
  Users,
  Map as MapIcon,
  Layers,
} from 'lucide-react';
import {
  MAP_LAYERS,
  PROJECTIONS,
  type MapLayer,
  type PlanetStats,
  type ProjectionType,
  type TerritoryInfo,
  type TerritoryViewMode,
} from '../lib/types';
import { formatCoord } from '../lib/projections';

interface PlanetStatsPanelProps {
  stats: PlanetStats | null;
  activeLayer: MapLayer;
  projection: ProjectionType;
  territoryViewMode: TerritoryViewMode;
  onChangeTerritoryViewMode: (m: TerritoryViewMode) => void;
  onFocusTerritory: (t: TerritoryInfo) => void;
  onFocusCoord: (lat: number, lon: number) => void;
  onEnableColonies: () => void;
}

function formatPop(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)} bi`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} mi`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)} mil`;
  return String(n);
}

function formatArea(km2: number): string {
  if (km2 >= 1_000_000) return `${(km2 / 1_000_000).toFixed(2)} M km²`;
  if (km2 >= 1_000) return `${(km2 / 1_000).toFixed(0)} mil km²`;
  return `${Math.round(km2)} km²`;
}

function borderBadgeClass(style: string): string {
  if (style === 'Artificial') {
    return 'bg-[#c78d46]/15 text-[#e0b277] border-[#c78d46]/40';
  }
  if (style === 'Mista') {
    return 'bg-[#4f8cc9]/15 text-[#9bc4ec] border-[#4f8cc9]/40';
  }
  return 'bg-[#4a9d74]/12 text-[#7fd1a8] border-[#4a9d74]/35';
}

const MetricCard: React.FC<{ label: string; value: string; sub?: string }> = ({
  label,
  value,
  sub,
}) => (
  <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm px-2 py-1.5">
    <div className="text-[10px] text-[#6c7785] truncate">{label}</div>
    <div className="text-[#e6ebf1] font-medium font-mono-data truncate">{value}</div>
    {sub && <div className="text-[10px] text-[#6c7785] font-mono-data truncate">{sub}</div>}
  </div>
);

export const PlanetStatsPanel: React.FC<PlanetStatsPanelProps> = ({
  stats,
  activeLayer,
  projection,
  territoryViewMode,
  onChangeTerritoryViewMode,
  onFocusTerritory,
  onFocusCoord,
  onEnableColonies,
}) => {
  const [tab, setTab] = useState<'physics' | 'territories'>('physics');
  const [subTab, setSubTab] = useState<'focus' | 'general'>('focus');

  if (!stats) {
    return (
      <aside className="w-80 shrink-0 bg-[#15191e] border-l border-[#2a313b] flex items-center justify-center text-xs text-[#6c7785]">
        Aguardando geração...
      </aside>
    );
  }

  const esiColor =
    stats.esi >= 0.78
      ? 'bg-[#4a9d74]'
      : stats.esi >= 0.55
        ? 'bg-[#c78d46]'
        : 'bg-[#c95d5d]';

  const layerShortLabel = MAP_LAYERS.find((l) => l.id === activeLayer)?.shortLabel ?? activeLayer;
  const projLabel = PROJECTIONS.find((p) => p.id === projection)?.label ?? projection;
  const surfaceAreaKm2 = 4 * Math.PI * stats.radiusKm * stats.radiusKm;
  const circumferenceKm = 2 * Math.PI * stats.radiusKm;

  const sortedByPop = [...stats.territories].sort((a, b) => b.population - a.population);
  const mostPopulated = sortedByPop.slice(0, 3);
  const leastPopulated = [...sortedByPop].reverse().slice(0, 3);
  const topCities = [...(stats.cities ?? [])]
    .sort((a, b) => b.population - a.population)
    .slice(0, 6);

  const renderModeSwitcher = () => (
    <div
      className="grid grid-cols-2 bg-[#0f1215] border border-[#2a313b] rounded-sm p-0.5 gap-0.5"
      role="group"
      aria-label="Modo de visualização de territórios"
    >
      <button
        onClick={() => onChangeTerritoryViewMode('political')}
        className={`py-1 px-2 rounded-[2px] text-[11px] font-medium transition-colors ${
          territoryViewMode === 'political'
            ? 'bg-[#1c2128] text-[#e6ebf1] border border-[#4f8cc9]/60'
            : 'text-[#95a0ae] hover:text-[#e6ebf1] border border-transparent'
        }`}
      >
        Político
      </button>
      <button
        onClick={() => onChangeTerritoryViewMode('life_frequency')}
        className={`py-1 px-2 rounded-[2px] text-[11px] font-medium transition-colors ${
          territoryViewMode === 'life_frequency'
            ? 'bg-[#1c2128] text-[#e6ebf1] border border-[#4f8cc9]/60'
            : 'text-[#95a0ae] hover:text-[#e6ebf1] border border-transparent'
        }`}
      >
        Frequência da Vida
      </button>
    </div>
  );

  const renderHeaderSummary = () => (
    <div className="pb-3 border-b border-[#2a313b]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#e6ebf1] leading-tight">{stats.name}</h2>
          <div className="text-xs text-[#95a0ae] mt-0.5">{stats.classLabel}</div>
        </div>
        <span
          className={`text-[11px] font-medium px-2 py-0.5 rounded border shrink-0 ${
            stats.habitable
              ? 'bg-[#4a9d74]/12 text-[#7fd1a8] border-[#4a9d74]/35'
              : 'bg-[#c95d5d]/12 text-[#e09393] border-[#c95d5d]/35'
          }`}
        >
          {stats.habitable ? 'Habitável' : 'Inabitável'}
        </span>
      </div>

      <div className="mt-3">
        <div className="flex justify-between text-[11px] mb-1">
          <span className="text-[#95a0ae]">Similaridade com a Terra (ESI)</span>
          <span className="font-semibold text-[#e6ebf1] font-mono-data">
            {stats.esi.toFixed(2)}
          </span>
        </div>
        <div className="h-1.5 rounded-sm bg-[#2a313b] overflow-hidden">
          <div
            className={`h-full transition-colors duration-300 ${esiColor}`}
            style={{ width: `${Math.round(stats.esi * 100)}%` }}
          />
        </div>
      </div>

      <div className="flex justify-between text-[11px] text-[#6c7785] mt-2 font-mono-data">
        <span>Gerado em {stats.generationMs} ms</span>
        {stats.estimatedPopulation > 0 && (
          <span className="text-[#95a0ae]">Pop. ~{formatPop(stats.estimatedPopulation)}</span>
        )}
      </div>
    </div>
  );

  const renderWaterBar = () => (
    <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2 space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="flex items-center gap-1 text-[#95a0ae]">
          <Droplets className="w-3.5 h-3.5 text-[#4f8cc9]" />
          Água / Terra / Gelo
        </span>
        <span className="font-mono-data text-[#e6ebf1]">
          {stats.waterCoveragePct.toFixed(0)}% / {stats.landCoveragePct.toFixed(0)}% /{' '}
          {stats.iceCoveragePct.toFixed(0)}%
        </span>
      </div>
      <div className="h-1.5 rounded-sm overflow-hidden flex bg-[#2a313b]">
        <div className="bg-[#4f8cc9]" style={{ width: `${stats.waterCoveragePct}%` }} />
        <div className="bg-[#4a9d74]" style={{ width: `${stats.landCoveragePct}%` }} />
      </div>
    </div>
  );

  const renderFocusContent = () => {
    switch (activeLayer) {
      case 'satellite':
        return (
          <div className="space-y-4">
            {renderHeaderSummary()}
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Compass className="w-3.5 h-3.5 text-[#4f8cc9]" />
                Síntese orbital
              </h3>
              {renderWaterBar()}
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <MetricCard label="Temp. Média" value={`${stats.meanTempC.toFixed(1)} °C`} />
                <MetricCard label="Efeito Estufa" value={`+${stats.greenhouseWarmingC.toFixed(0)} °C`} />
                <MetricCard
                  label="Pressão Atm."
                  value={
                    stats.surfacePressureAtm < 0.01
                      ? '< 0.001 atm'
                      : `${stats.surfacePressureAtm.toFixed(2)} atm`
                  }
                />
                <MetricCard label="Gravidade" value={`${stats.gravityG.toFixed(2)} g`} />
              </div>
            </section>
            <section>
              <h3 className="text-xs font-medium text-[#b6c0cc] mb-2">Gases dominantes</h3>
              <div className="h-2 rounded-sm overflow-hidden flex border border-[#2a313b] mb-2">
                {stats.atmosphere.map((g) => (
                  <div
                    key={g.symbol}
                    style={{ width: `${g.percentage}%`, backgroundColor: g.color }}
                    title={`${g.name}: ${g.percentage.toFixed(1)}%`}
                  />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                {stats.atmosphere.slice(0, 4).map((g) => (
                  <div key={g.symbol} className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#95a0ae] truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                        style={{ backgroundColor: g.color }}
                      />
                      <span className="truncate">{g.symbol}</span>
                    </span>
                    <span className="text-[#e6ebf1] font-mono-data">{g.percentage.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <h3 className="text-xs font-medium text-[#b6c0cc] mb-2">Principais biomas</h3>
              <div className="space-y-1.5">
                {stats.biomeBreakdown.slice(0, 5).map((b) => (
                  <div key={b.id} className="text-[11px]">
                    <div className="flex justify-between mb-0.5">
                      <span className="flex items-center gap-1.5 text-[#95a0ae] truncate">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                          style={{ backgroundColor: b.color }}
                        />
                        <span className="truncate">{b.name}</span>
                      </span>
                      <span className="font-mono-data text-[#95a0ae]">{b.percentage.toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        );

      case 'elevation':
        return (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Mountain className="w-3.5 h-3.5 text-[#4f8cc9]" />
                Relevo e batimetria
              </h3>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <MetricCard label="Pico Máximo" value={`+${(stats.highestPeakM / 1000).toFixed(2)} km`} />
                <MetricCard label="Fossa Máxima" value={`${(stats.deepestTrenchM / 1000).toFixed(2)} km`} />
                <MetricCard
                  label="Alt. Média (Terra)"
                  value={`${Math.round(stats.meanLandElevationM).toLocaleString('pt-BR')} m`}
                />
                <MetricCard
                  label="Prof. Média (Mar)"
                  value={`-${Math.round(stats.meanOceanDepthM).toLocaleString('pt-BR')} m`}
                />
                <MetricCard
                  label="Média Global"
                  value={`${Math.round(stats.meanElevationM).toLocaleString('pt-BR')} m`}
                />
                <MetricCard label="Placas Tect." value={`${stats.plateCount} (${stats.continentalPlateCount} cont.)`} />
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-medium text-[#b6c0cc]">Distribuição hipsométrica</h3>
              <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2.5 space-y-2">
                <div className="h-2.5 rounded-sm overflow-hidden flex border border-[#2a313b]">
                  <div className="bg-[#4a9d74]" style={{ width: `${stats.lowlandPct}%` }} />
                  <div className="bg-[#c78d46]" style={{ width: `${stats.highlandPct}%` }} />
                  <div className="bg-[#cbd5e1]" style={{ width: `${stats.mountainPct}%` }} />
                </div>
                <div className="space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="flex items-center gap-1.5 text-[#95a0ae]">
                      <span className="w-2.5 h-2.5 rounded-[2px] bg-[#4a9d74]" />
                      Planícies (&lt; 800 m)
                    </span>
                    <span className="font-mono-data text-[#e6ebf1]">{stats.lowlandPct.toFixed(1)}%</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="flex items-center gap-1.5 text-[#95a0ae]">
                      <span className="w-2.5 h-2.5 rounded-[2px] bg-[#c78d46]" />
                      Planaltos (800–2200 m)
                    </span>
                    <span className="font-mono-data text-[#e6ebf1]">{stats.highlandPct.toFixed(1)}%</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="flex items-center gap-1.5 text-[#95a0ae]">
                      <span className="w-2.5 h-2.5 rounded-[2px] bg-[#cbd5e1]" />
                      Cordilheiras (&gt; 2200 m)
                    </span>
                    <span className="font-mono-data text-[#e6ebf1]">{stats.mountainPct.toFixed(1)}%</span>
                  </div>
                </div>
              </div>
            </section>
            {renderWaterBar()}
          </div>
        );

      case 'infrared':
        return (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Thermometer className="w-3.5 h-3.5 text-[#e86c28]" />
                Perfil térmico (FLIR)
              </h3>
              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-1.5">
                  <div className="text-[10px] text-[#95a0ae]">Mínima</div>
                  <div className="text-xs font-semibold font-mono-data text-[#e6ebf1]">
                    {stats.minTempC.toFixed(0)} °C
                  </div>
                  <div className="text-[10px] text-[#6c7785] font-mono-data">
                    {(stats.minTempC + 273.15).toFixed(0)} K
                  </div>
                </div>
                <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-1.5">
                  <div className="text-[10px] text-[#95a0ae]">Média</div>
                  <div className="text-xs font-semibold font-mono-data text-[#e6ebf1]">
                    {stats.meanTempC.toFixed(1)} °C
                  </div>
                  <div className="text-[10px] text-[#6c7785] font-mono-data">
                    {(stats.meanTempC + 273.15).toFixed(0)} K
                  </div>
                </div>
                <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-1.5">
                  <div className="text-[10px] text-[#95a0ae]">Máxima</div>
                  <div className="text-xs font-semibold font-mono-data text-[#e6ebf1]">
                    {stats.maxTempC.toFixed(0)} °C
                  </div>
                  <div className="text-[10px] text-[#6c7785] font-mono-data">
                    {(stats.maxTempC + 273.15).toFixed(0)} K
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <MetricCard label="Fluxo IR Médio" value={`${stats.meanIrFluxWM2.toFixed(0)} W/m²`} />
                <MetricCard label="Pico IR (σT⁴)" value={`${stats.maxIrFluxWM2.toFixed(0)} W/m²`} />
                <MetricCard label="Efeito Estufa" value={`+${stats.greenhouseWarmingC.toFixed(0)} °C`} />
                <MetricCard label="Albedo" value={stats.albedo.toFixed(2)} />
                <MetricCard label="Anom. Térmica" value={`${stats.thermalAnomalyPct.toFixed(1)}%`} />
                <MetricCard label="Hotspots" value={String(stats.hotspots?.length ?? 0)} />
              </div>
            </section>
            {stats.star && (
              <section>
                <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc] mb-2">
                  <Sun className="w-3.5 h-3.5 text-[#c78d46]" />
                  Fonte estelar
                </h3>
                <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2.5 text-[11px] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#e6ebf1]">{stats.star.name}</span>
                    <span className="font-mono-data text-[#95a0ae]">{stats.star.spectralClass}</span>
                  </div>
                  <div className="flex justify-between font-mono-data text-[#95a0ae]">
                    <span>{Math.round(stats.star.tempK)} K</span>
                    <span>{stats.star.luminositySolar.toFixed(2)} L☉</span>
                    <span>{stats.orbitalDistanceAu.toFixed(2)} UA</span>
                  </div>
                </div>
              </section>
            )}
          </div>
        );

      case 'water': {
        const modPct = Math.max(0, 100 - stats.aridLandPct - stats.humidLandPct);
        return (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Droplets className="w-3.5 h-3.5 text-[#4f8cc9]" />
                Chuva, umidade e rios
              </h3>
              {renderWaterBar()}
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <MetricCard
                  label="Precip. Média"
                  value={`${Math.round(stats.meanPrecipitationMmYr)} mm/ano`}
                />
                <MetricCard
                  label="Precip. Máxima"
                  value={`${Math.round(stats.maxPrecipitationMmYr)} mm/ano`}
                />
                <MetricCard
                  label="Umidade Cont."
                  value={`${stats.meanLandMoisturePct.toFixed(1)}%`}
                />
                <MetricCard
                  label="Rede Fluvial"
                  value={`${stats.riverCoveragePct.toFixed(1)}%`}
                  sub="da área emersa"
                />
                <MetricCard
                  label="Chuva Orográfica"
                  value={`${stats.orographicRainPct.toFixed(1)}%`}
                />
                <MetricCard
                  label="Sombra de Chuva"
                  value={`${stats.rainShadowPct.toFixed(1)}%`}
                />
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Wind className="w-3.5 h-3.5 text-[#7dd3fc]" />
                Balanço hídrico e ventos
              </h3>
              <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2.5 space-y-2">
                <div className="h-2.5 rounded-sm overflow-hidden flex border border-[#2a313b]">
                  <div className="bg-[#b8864b]" style={{ width: `${stats.aridLandPct}%` }} />
                  <div className="bg-[#5ea666]" style={{ width: `${modPct}%` }} />
                  <div className="bg-[#2b6cb0]" style={{ width: `${stats.humidLandPct}%` }} />
                </div>
                <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-data">
                  <span className="text-[#d6ab72]">Árido {stats.aridLandPct.toFixed(0)}%</span>
                  <span className="text-[#86d18e] text-center">Mod. {modPct.toFixed(0)}%</span>
                  <span className="text-[#7db6f0] text-right">Úmido {stats.humidLandPct.toFixed(0)}%</span>
                </div>
                <div className="flex justify-between text-[11px] pt-1.5 border-t border-[#2a313b]">
                  <span className="text-[#95a0ae]">Vento médio global</span>
                  <span className="font-mono-data text-[#e6ebf1]">
                    {stats.meanWindSpeedKmh.toFixed(1)} km/h
                  </span>
                </div>
              </div>
            </section>
          </div>
        );
      }

      case 'biomes':
        return (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Trees className="w-3.5 h-3.5 text-[#4a9d74]" />
                Ecossistemas ({stats.biomeBreakdown.length} biomas)
              </h3>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <MetricCard label="Temp. Média" value={`${stats.meanTempC.toFixed(1)} °C`} />
                <MetricCard label="Umidade Cont." value={`${stats.meanLandMoisturePct.toFixed(1)}%`} />
              </div>
              <div className="space-y-2 pt-1">
                {stats.biomeBreakdown.map((b) => {
                  const area = (b.percentage / 100) * surfaceAreaKm2;
                  return (
                    <div key={b.id} className="text-[11px]">
                      <div className="flex justify-between gap-2 mb-0.5">
                        <span className="flex items-center gap-1.5 text-[#e6ebf1] truncate">
                          <span
                            className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                            style={{ backgroundColor: b.color }}
                          />
                          <span className="truncate">{b.name}</span>
                        </span>
                        <span className="font-mono-data text-[#95a0ae] shrink-0">
                          {b.percentage.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-1 bg-[#2a313b] rounded-sm overflow-hidden">
                        <div
                          className="h-full"
                          style={{ width: `${Math.min(100, b.percentage)}%`, backgroundColor: b.color }}
                        />
                      </div>
                      <div className="text-[10px] text-[#6c7785] font-mono-data mt-0.5">
                        ~{formatArea(area)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        );

      case 'tectonics':
        return (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Flame className="w-3.5 h-3.5 text-[#c78d46]" />
                Dinâmica tectônica
              </h3>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <MetricCard label="Total de Placas" value={String(stats.plateCount)} />
                <MetricCard
                  label="Cont. / Oceânicas"
                  value={`${stats.continentalPlateCount} / ${stats.oceanicPlateCount}`}
                />
                <MetricCard label="Convergentes" value={`${stats.convergentZonePct.toFixed(1)}%`} />
                <MetricCard label="Divergentes" value={`${stats.divergentZonePct.toFixed(1)}%`} />
                <MetricCard label="Vulcanismo Ativo" value={`${stats.activeVolcanismPct.toFixed(1)}%`} />
                <MetricCard label="Hotspots" value={String(stats.hotspots?.length ?? 0)} />
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-medium text-[#b6c0cc]">Hotspots e plumas do manto</h3>
              {!stats.hotspots || stats.hotspots.length === 0 ? (
                <div className="text-xs text-[#6c7785] bg-[#0f1215] border border-[#2a313b] rounded-sm p-3 text-center">
                  Nenhum hotspot ativo neste planeta.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {stats.hotspots.map((hs) => (
                    <button
                      key={hs.id}
                      onClick={() => onFocusCoord(hs.lat, hs.lon)}
                      className="w-full text-left bg-[#0f1215] hover:bg-[#1c2128] border border-[#2a313b] hover:border-[#c78d46]/60 rounded-sm p-2 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-[#fde68a] truncate">{hs.name}</span>
                        <span className="text-[10px] text-[#95a0ae] shrink-0">
                          {hs.isOceanic ? 'Oceânico' : 'Continental'}
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px] font-mono-data text-[#6c7785] mt-1">
                        <span>{formatCoord(hs.lat, hs.lon)}</span>
                        <span>Intens. {Math.round(hs.intensity * 100)}%</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        );

      case 'territories':
        return (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <Users className="w-3.5 h-3.5 text-[#fbbf24]" />
                Frequência da vida
              </h3>
              {renderModeSwitcher()}
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <MetricCard
                  label="População Total"
                  value={stats.estimatedPopulation > 0 ? `~${formatPop(stats.estimatedPopulation)}` : '0'}
                />
                <MetricCard
                  label="Terra Habitada"
                  value={`${stats.inhabitedLandPct.toFixed(1)}%`}
                />
                <MetricCard
                  label="Densidade Média"
                  value={`${stats.meanPopulationDensity.toFixed(1)} /km²`}
                />
                <MetricCard
                  label="Pico Urbano"
                  value={`${Math.round(stats.peakPopulationDensity)} /km²`}
                />
              </div>
            </section>

            {stats.territories.length === 0 ? (
              <div className="text-center py-5 px-3 space-y-2.5 bg-[#0f1215] border border-[#2a313b] rounded-sm">
                <div className="text-xs text-[#95a0ae]">
                  Sem população ativa detectada neste planeta.
                </div>
                <button
                  onClick={onEnableColonies}
                  className="px-3 py-1.5 rounded bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] text-xs font-medium transition-colors"
                >
                  Gerar colônias / territórios
                </button>
              </div>
            ) : (
              <>
                <section className="space-y-1.5">
                  <h3 className="text-xs font-medium text-[#b6c0cc]">Áreas mais populadas</h3>
                  {mostPopulated.map((t) => (
                    <button
                      key={`max-${t.id}`}
                      onClick={() => onFocusTerritory(t)}
                      className="w-full text-left bg-[#0f1215] hover:bg-[#1c2128] border border-[#2a313b] hover:border-[#e67835]/60 rounded-sm p-2 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                            style={{ backgroundColor: t.color }}
                          />
                          <span className="text-[#e6ebf1] font-medium truncate">{t.name}</span>
                        </span>
                        <span className="font-mono-data text-[#fbbf24] shrink-0">
                          ~{formatPop(t.population)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px] font-mono-data text-[#95a0ae] mt-0.5">
                        <span>{t.densityPerKm2.toFixed(1)} hab/km²</span>
                        <span>{t.borderStyle}</span>
                      </div>
                    </button>
                  ))}
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-xs font-medium text-[#b6c0cc]">Áreas menos populadas</h3>
                  {leastPopulated.map((t) => (
                    <button
                      key={`min-${t.id}`}
                      onClick={() => onFocusTerritory(t)}
                      className="w-full text-left bg-[#0f1215] hover:bg-[#1c2128] border border-[#2a313b] hover:border-[#4f8cc9]/60 rounded-sm p-2 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                            style={{ backgroundColor: t.color }}
                          />
                          <span className="text-[#e6ebf1] truncate">{t.name}</span>
                        </span>
                        <span className="font-mono-data text-[#95a0ae] shrink-0">
                          ~{formatPop(t.population)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px] font-mono-data text-[#6c7785] mt-0.5">
                        <span>{t.densityPerKm2.toFixed(1)} hab/km²</span>
                        <span>{t.dominantBiome}</span>
                      </div>
                    </button>
                  ))}
                </section>

                {topCities.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="text-xs font-medium text-[#b6c0cc]">Principais cidades</h3>
                    <div className="space-y-1">
                      {topCities.map((c, idx) => (
                        <button
                          key={`${c.territoryId}-${c.name}-${idx}`}
                          onClick={() => onFocusCoord(c.lat, c.lon)}
                          className="w-full flex items-center justify-between gap-2 bg-[#0f1215] hover:bg-[#1c2128] border border-[#2a313b] rounded-sm px-2 py-1.5 text-[11px] transition-colors"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor:
                                  c.tier === 1 ? '#fbbf24' : c.tier === 2 ? '#fb923c' : '#7dd3fc',
                              }}
                            />
                            <span className="text-[#e6ebf1] truncate">{c.name}</span>
                          </span>
                          <span className="font-mono-data text-[#95a0ae] shrink-0">
                            ~{formatPop(c.population)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        );

      case 'atlas':
        return (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc]">
                <MapIcon className="w-3.5 h-3.5 text-[#4f8cc9]" />
                Resumo cartográfico
              </h3>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="col-span-2 bg-[#0f1215] border border-[#2a313b] rounded-sm px-2 py-1.5">
                  <div className="text-[10px] text-[#6c7785]">Projeção ativa</div>
                  <div className="text-[#e6ebf1] font-medium truncate">{projLabel}</div>
                </div>
                <MetricCard label="Área Total" value={formatArea(surfaceAreaKm2)} />
                <MetricCard
                  label="Circunferência"
                  value={`${Math.round(circumferenceKm).toLocaleString('pt-BR')} km`}
                />
                <MetricCard label="Raio Médio" value={`${Math.round(stats.radiusKm).toLocaleString('pt-BR')} km`} />
                <MetricCard label="Incl. Axial" value={`${stats.axialTiltDeg.toFixed(1)}°`} />
                <MetricCard label="Territórios" value={String(stats.territoryCount)} />
                <MetricCard label="Cidades Mapeadas" value={String(stats.cities?.length ?? 0)} />
              </div>
            </section>
            {renderWaterBar()}
            <section className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2.5 text-[11px] font-mono-data text-[#95a0ae] space-y-1">
              <div className="flex justify-between">
                <span>Ponto mais alto</span>
                <span className="text-[#e6ebf1]">+{(stats.highestPeakM / 1000).toFixed(2)} km</span>
              </div>
              <div className="flex justify-between">
                <span>Ponto mais profundo</span>
                <span className="text-[#e6ebf1]">{(stats.deepestTrenchM / 1000).toFixed(2)} km</span>
              </div>
              <div className="flex justify-between">
                <span>Rede fluvial ativa</span>
                <span className="text-[#e6ebf1]">{stats.riverCoveragePct.toFixed(1)}%</span>
              </div>
            </section>
          </div>
        );
    }
  };

  const renderGeneralContent = () => (
    <div className="space-y-4">
      {renderHeaderSummary()}

      {/* Host Star Telemetry */}
      {stats.star && (
        <section>
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc] mb-2">
            <Sun className="w-3.5 h-3.5 text-[#c78d46]" />
            Estrela hospedeira
          </h3>
          <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-3 h-3 rounded-[2px] shrink-0 border border-white/25"
                  style={{ backgroundColor: stats.star.colorHex }}
                />
                <span className="text-xs font-medium text-[#e6ebf1] truncate">
                  {stats.star.name}
                </span>
              </div>
              <span className="text-[10px] font-mono-data px-1.5 py-0.5 rounded-sm bg-[#1c2128] border border-[#2a313b] text-[#e6ebf1]">
                {stats.star.spectralClass}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono-data">
              <div>
                <div className="text-[10px] font-sans text-[#6c7785]">Massa</div>
                <div className="text-[#e6ebf1]">{stats.star.massSolar.toFixed(2)} M☉</div>
              </div>
              <div>
                <div className="text-[10px] font-sans text-[#6c7785]">Raio</div>
                <div className="text-[#e6ebf1]">{stats.star.radiusSolar.toFixed(2)} R☉</div>
              </div>
              <div>
                <div className="text-[10px] font-sans text-[#6c7785]">Temperatura</div>
                <div className="text-[#e6ebf1]">{Math.round(stats.star.tempK)} K</div>
              </div>
              <div>
                <div className="text-[10px] font-sans text-[#6c7785]">Luminosidade</div>
                <div className="text-[#e6ebf1]">{stats.star.luminositySolar.toFixed(2)} L☉</div>
              </div>
            </div>
            <div className="flex items-center justify-between text-[10px] pt-1.5 border-t border-[#2a313b]">
              <span className="font-mono-data text-[#95a0ae]">
                ZH: {stats.star.hzInnerAu.toFixed(2)}–{stats.star.hzOuterAu.toFixed(2)} UA
              </span>
              <span className={stats.star.inHabitableZone ? 'text-[#7fd1a8]' : 'text-[#e0b277]'}>
                {stats.star.inHabitableZone ? 'Na zona habitável' : 'Fora da zona'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Physical Telemetry Grid */}
      <section>
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc] mb-2">
          <Compass className="w-3.5 h-3.5 text-[#6c7785]" />
          Parâmetros físicos e orbitais
        </h3>
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          {[
            ['Massa', `${stats.massEarth.toFixed(2)} M⊕`],
            ['Raio', `${Math.round(stats.radiusKm).toLocaleString('pt-BR')} km`],
            ['Densidade', `${stats.densityGCm3.toFixed(2)} g/cm³`],
            ['Gravidade', `${stats.gravityG.toFixed(2)} g (${stats.gravityMS2.toFixed(1)} m/s²)`],
            ['Vel. Escape', `${stats.escapeVelocityKmS.toFixed(2)} km/s`],
            ['Dist. Orbital', `${stats.orbitalDistanceAu.toFixed(2)} UA`],
            ['Ano Orbital', `${Math.round(stats.orbitalPeriodDays)} dias`],
            ['Duração do Dia', `${stats.rotationPeriodHours.toFixed(1)} h`],
            ['Inclinação Axial', `${stats.axialTiltDeg.toFixed(1)}°`],
            ['Albedo', stats.albedo.toFixed(2)],
            [
              'Pressão Atm.',
              stats.surfacePressureAtm < 0.01
                ? '< 0.001 atm'
                : `${stats.surfacePressureAtm.toFixed(2)} atm`,
            ],
            ['Efeito Estufa', `+${stats.greenhouseWarmingC.toFixed(0)} °C`],
          ].map(([label, value]) => (
            <MetricCard key={label} label={label} value={value} />
          ))}
        </div>
      </section>

      {/* Atmosphere Composition */}
      <section>
        <h3 className="text-xs font-medium text-[#b6c0cc] mb-2">Composição atmosférica</h3>
        <div className="h-2.5 rounded-sm overflow-hidden flex border border-[#2a313b]">
          {stats.atmosphere.map((g) => (
            <div
              key={g.symbol}
              style={{ width: `${g.percentage}%`, backgroundColor: g.color }}
              title={`${g.name}: ${g.percentage.toFixed(1)}%`}
            />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2 text-xs">
          {stats.atmosphere.map((g) => (
            <div key={g.symbol} className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[#95a0ae] truncate">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                  style={{ backgroundColor: g.color }}
                />
                <span className="truncate">{g.symbol}</span>
              </span>
              <span className="text-[#e6ebf1] font-mono-data">{g.percentage.toFixed(1)}%</span>
            </div>
          ))}
        </div>
      </section>

      {/* Temperature & Surface */}
      <section>
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-[#b6c0cc] mb-2">
          <Thermometer className="w-3.5 h-3.5 text-[#6c7785]" />
          Temperatura e superfície
        </h3>
        <div className="grid grid-cols-3 gap-1.5 text-center mb-2">
          <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-1.5">
            <div className="text-[10px] text-[#95a0ae]">Mínima</div>
            <div className="text-xs font-semibold font-mono-data text-[#e6ebf1]">
              {stats.minTempC.toFixed(0)} °C
            </div>
            <div className="text-[10px] text-[#6c7785] font-mono-data">
              {(stats.minTempC + 273.15).toFixed(0)} K
            </div>
          </div>
          <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-1.5">
            <div className="text-[10px] text-[#95a0ae]">Média</div>
            <div className="text-xs font-semibold font-mono-data text-[#e6ebf1]">
              {stats.meanTempC.toFixed(1)} °C
            </div>
            <div className="text-[10px] text-[#6c7785] font-mono-data">
              {(stats.meanTempC + 273.15).toFixed(0)} K
            </div>
          </div>
          <div className="bg-[#0f1215] border border-[#2a313b] rounded-sm p-1.5">
            <div className="text-[10px] text-[#95a0ae]">Máxima</div>
            <div className="text-xs font-semibold font-mono-data text-[#e6ebf1]">
              {stats.maxTempC.toFixed(0)} °C
            </div>
            <div className="text-[10px] text-[#6c7785] font-mono-data">
              {(stats.maxTempC + 273.15).toFixed(0)} K
            </div>
          </div>
        </div>
        {renderWaterBar()}
        <div className="flex justify-between text-[11px] text-[#95a0ae] font-mono-data mt-1.5 px-1">
          <span>Pico +{(stats.highestPeakM / 1000).toFixed(2)} km</span>
          <span>Fossa {(stats.deepestTrenchM / 1000).toFixed(2)} km</span>
        </div>
      </section>

      {/* Biome Breakdown */}
      <section>
        <h3 className="text-xs font-medium text-[#b6c0cc] mb-2">Distribuição de biomas</h3>
        <div className="space-y-1.5">
          {stats.biomeBreakdown.slice(0, 8).map((b) => (
            <div key={b.id} className="text-[11px]">
              <div className="flex justify-between mb-0.5">
                <span className="flex items-center gap-1.5 text-[#95a0ae] truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-white/15"
                    style={{ backgroundColor: b.color }}
                  />
                  <span className="truncate">{b.name}</span>
                </span>
                <span className="font-mono-data text-[#95a0ae]">{b.percentage.toFixed(1)}%</span>
              </div>
              <div className="h-1 bg-[#2a313b] rounded-sm overflow-hidden">
                <div
                  className="h-full"
                  style={{ width: `${Math.min(100, b.percentage)}%`, backgroundColor: b.color }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );

  return (
    <aside className="w-80 shrink-0 bg-[#15191e] border-l border-[#2a313b] flex flex-col min-h-0">
      {/* Main Tabs */}
      <div className="grid grid-cols-2 border-b border-[#2a313b] shrink-0">
        <button
          onClick={() => setTab('physics')}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
            tab === 'physics'
              ? 'border-[#4f8cc9] text-[#e6ebf1] bg-[#1c2128]/50'
              : 'border-transparent text-[#95a0ae] hover:text-[#e6ebf1]'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          Planeta
        </button>
        <button
          onClick={() => setTab('territories')}
          className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
            tab === 'territories'
              ? 'border-[#4f8cc9] text-[#e6ebf1] bg-[#1c2128]/50'
              : 'border-transparent text-[#95a0ae] hover:text-[#e6ebf1]'
          }`}
        >
          <Flag className="w-3.5 h-3.5" />
          Territórios ({stats.territoryCount})
        </button>
      </div>

      {tab === 'physics' ? (
        <>
          {/* Contextual Sub-tabs inside Planeta */}
          <div className="grid grid-cols-2 gap-1 p-2 border-b border-[#2a313b] bg-[#12161a] shrink-0">
            <button
              onClick={() => setSubTab('focus')}
              className={`flex items-center justify-center gap-1 py-1 px-2 rounded-sm text-[11px] font-medium border transition-colors truncate ${
                subTab === 'focus'
                  ? 'bg-[#1c2128] border-[#4f8cc9]/70 text-[#e6ebf1]'
                  : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
              }`}
              title={`Dados da camada ${layerShortLabel}`}
            >
              <Layers className="w-3 h-3 shrink-0 text-[#4f8cc9]" />
              <span className="truncate">{layerShortLabel}</span>
            </button>
            <button
              onClick={() => setSubTab('general')}
              className={`flex items-center justify-center gap-1 py-1 px-2 rounded-sm text-[11px] font-medium border transition-colors ${
                subTab === 'general'
                  ? 'bg-[#1c2128] border-[#4f8cc9]/70 text-[#e6ebf1]'
                  : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
              }`}
            >
              Geral
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3">
            {subTab === 'focus' ? renderFocusContent() : renderGeneralContent()}
          </div>
        </>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {stats.territories.length > 0 && renderModeSwitcher()}
          {stats.territories.length === 0 ? (
            <div className="text-center py-8 px-3 space-y-3">
              <div className="text-xs text-[#95a0ae]">
                Este planeta é classificado como inabitável, portanto não possui territórios naturais.
              </div>
              <button
                onClick={onEnableColonies}
                className="px-3 py-1.5 rounded bg-[#1c2128] hover:bg-[#252c36] border border-[#2a313b] text-[#e6ebf1] text-xs font-medium transition-colors"
              >
                Gerar colônias / territórios
              </button>
            </div>
          ) : (
            stats.territories.map((t) => (
              <button
                key={t.id}
                onClick={() => onFocusTerritory(t)}
                className="w-full text-left bg-[#0f1215] hover:bg-[#1c2128] border border-[#2a313b] hover:border-[#4f8cc9]/60 rounded p-2.5 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-[2px] shrink-0 border border-white/20"
                      style={{ backgroundColor: t.color }}
                    />
                    <span className="text-xs font-medium text-[#e6ebf1] truncate">{t.name}</span>
                  </span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-sm border shrink-0 ${borderBadgeClass(t.borderStyle)}`}
                  >
                    {t.borderStyle}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 mt-1.5 text-[11px] text-[#95a0ae] font-mono-data">
                  <span>Área {formatArea(t.areaKm2)}</span>
                  <span>Pop. ~{formatPop(t.population)}</span>
                  <span>{t.densityPerKm2.toFixed(1)} hab/km²</span>
                  <span>{t.meanTempC.toFixed(1)} °C</span>
                </div>
                <div className="flex justify-between text-[10px] text-[#6c7785] mt-1 font-mono-data">
                  <span className="font-sans truncate pr-2">{t.dominantBiome}</span>
                  <span className="shrink-0">{formatCoord(t.capitalLat, t.capitalLon)}</span>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </aside>
  );
};
