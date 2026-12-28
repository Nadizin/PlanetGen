import React, { useState } from 'react';
import { Activity, Flag, Thermometer, Droplets, Compass, Sun } from 'lucide-react';
import type { PlanetStats, TerritoryInfo } from '../lib/types';
import { formatCoord } from '../lib/projections';

interface PlanetStatsPanelProps {
  stats: PlanetStats | null;
  onFocusTerritory: (t: TerritoryInfo) => void;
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

export const PlanetStatsPanel: React.FC<PlanetStatsPanelProps> = ({
  stats,
  onFocusTerritory,
  onEnableColonies,
}) => {
  const [tab, setTab] = useState<'physics' | 'territories'>('physics');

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

  return (
    <aside className="w-80 shrink-0 bg-[#15191e] border-l border-[#2a313b] flex flex-col min-h-0">
      {/* Tabs */}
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
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* Header & ESI Gauge */}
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
                  <span
                    className={
                      stats.star.inHabitableZone ? 'text-[#7fd1a8]' : 'text-[#e0b277]'
                    }
                  >
                    {stats.star.inHabitableZone ? 'Na zona habitável' : 'Fora da zona'}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* Physical Telemetry Grid (Universe Sandbox Style) */}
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
                ['Pressão Atm.', stats.surfacePressureAtm < 0.01 ? '< 0.001 atm' : `${stats.surfacePressureAtm.toFixed(2)} atm`],
                ['Efeito Estufa', `+${stats.greenhouseWarmingC.toFixed(0)} °C`],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="bg-[#0f1215] border border-[#2a313b] rounded-sm px-2 py-1.5"
                >
                  <div className="text-[10px] text-[#6c7785]">{label}</div>
                  <div className="text-[#e6ebf1] font-medium font-mono-data truncate">{value}</div>
                </div>
              ))}
            </div>
          </section>

          {/* Atmosphere Composition */}
          <section>
            <h3 className="text-xs font-medium text-[#b6c0cc] mb-2">
              Composição atmosférica
            </h3>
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
                  <span className="text-[#e6ebf1] font-mono-data">
                    {g.percentage.toFixed(1)}%
                  </span>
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
              <div className="flex justify-between text-[11px] text-[#95a0ae] font-mono-data pt-0.5">
                <span>Pico +{(stats.highestPeakM / 1000).toFixed(2)} km</span>
                <span>Fossa {(stats.deepestTrenchM / 1000).toFixed(2)} km</span>
              </div>
              <div className="flex justify-between text-[11px] text-[#95a0ae] font-mono-data pt-0.5 border-t border-[#2a313b]">
                <span>Placas: {stats.plateCount}</span>
                <span>Hotspots: {stats.hotspots?.length ?? 0}</span>
              </div>
            </div>
          </section>

          {/* Biome Breakdown */}
          <section>
            <h3 className="text-xs font-medium text-[#b6c0cc] mb-2">
              Distribuição de biomas
            </h3>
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
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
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
                  <span className="text-[11px] text-[#95a0ae] font-mono-data shrink-0">
                    {t.landSharePct.toFixed(1)}%
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 mt-1.5 text-[11px] text-[#95a0ae] font-mono-data">
                  <span>Área {formatArea(t.areaKm2)}</span>
                  <span>Pop. ~{formatPop(t.population)}</span>
                  <span className="truncate font-sans">{t.dominantBiome}</span>
                  <span>{t.meanTempC.toFixed(1)} °C</span>
                </div>
                <div className="text-[10px] text-[#6c7785] mt-1 font-mono-data">
                  Capital {formatCoord(t.capitalLat, t.capitalLon)}
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </aside>
  );
};
