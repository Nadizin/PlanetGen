import React from 'react';
import { MapPin, X } from 'lucide-react';
import type { PointInspection } from '../lib/types';
import { formatCoord } from '../lib/projections';

interface PointInspectorHudProps {
  data: PointInspection | null;
  pinned: boolean;
  onClearPin: () => void;
}

export const PointInspectorHud: React.FC<PointInspectorHudProps> = ({
  data,
  pinned,
  onClearPin,
}) => {
  if (!data) return null;

  return (
    <div className="absolute bottom-3 left-3 w-64 bg-[#15191e]/95 border border-[#2a313b] rounded px-3 py-2 shadow-xl">
      <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-[#2a313b]">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#e6ebf1] font-mono-data">
          <MapPin className={`w-3.5 h-3.5 ${pinned ? 'text-[#4f8cc9]' : 'text-[#95a0ae]'}`} />
          <span>{formatCoord(data.lat, data.lon)}</span>
        </div>
        {pinned && (
          <button
            onClick={onClearPin}
            className="text-[#95a0ae] hover:text-[#e6ebf1] transition-colors"
            title="Soltar ponto fixado"
            aria-label="Soltar ponto fixado"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <div>
          <span className="text-[#6c7785] text-[10px]">Bioma</span>
          <div className="text-[#e6ebf1] font-medium truncate">{data.biome}</div>
        </div>
        <div>
          <span className="text-[#6c7785] text-[10px]">
            {data.isWater ? 'Profundidade' : 'Altitude'}
          </span>
          <div className="text-[#e6ebf1] font-medium font-mono-data">
            {data.isWater
              ? `-${Math.round(data.waterDepthM).toLocaleString('pt-BR')} m`
              : `+${Math.round(data.elevationM).toLocaleString('pt-BR')} m`}
          </div>
        </div>
        <div>
          <span className="text-[#6c7785] text-[10px]">Temperatura</span>
          <div className="text-[#e6ebf1] font-medium font-mono-data">
            {data.temperatureC.toFixed(1)} °C ({data.temperatureK.toFixed(0)} K)
          </div>
        </div>
        <div>
          <span className="text-[#6c7785] text-[10px]">Fluxo IR (σT⁴)</span>
          <div className="text-[#e6ebf1] font-medium font-mono-data">
            {data.irFluxWM2.toFixed(0)} W/m²
          </div>
        </div>
        <div>
          <span className="text-[#6c7785] text-[10px]">Umidade / Chuva</span>
          <div className="text-[#e6ebf1] font-medium font-mono-data">
            {data.moisture.toFixed(0)}% / {Math.round(data.precipitationMmYr)} mm
          </div>
        </div>
        <div>
          <span className="text-[#6c7785] text-[10px]">Placa #{data.plateId}</span>
          <div className="text-[#e6ebf1] font-medium truncate">{data.plateType}</div>
        </div>
        <div className="col-span-2">
          <span className="text-[#6c7785] text-[10px]">Vento predominante</span>
          <div className="text-[#e6ebf1] font-medium font-mono-data">
            {data.windDirLabel} ({Math.round(data.windSpeedKmh)} km/h)
          </div>
        </div>
        {(!data.isWater || data.populationDensityKm2 > 0) && (
          <div className="col-span-2">
            <span className="text-[#6c7785] text-[10px]">Frequência da vida / População</span>
            <div className="text-[#e6ebf1] font-medium font-mono-data">
              {data.lifeActivityLabel} ·{' '}
              {data.populationDensityKm2 >= 1
                ? `${Math.round(data.populationDensityKm2)} hab/km²`
                : `${data.populationDensityKm2.toFixed(2)} hab/km²`}
            </div>
          </div>
        )}
      </div>

      {(data.territoryName ||
        data.hotspotName ||
        data.volcanism > 0.35 ||
        data.riverFlow > 0.56 ||
        data.orographicEffect > 0.22 ||
        data.orographicEffect < -0.22) && (
        <div className="mt-1.5 pt-1.5 border-t border-[#2a313b] flex flex-wrap gap-1.5 text-[10px]">
          {data.territoryName && (
            <span className="px-1.5 py-0.5 rounded-sm bg-[#1c2128] border border-[#2a313b] text-[#e6ebf1] truncate max-w-full">
              {data.territoryName}
            </span>
          )}
          {data.hotspotName && (
            <span className="px-1.5 py-0.5 rounded-sm bg-[#c78d46]/20 border border-[#c78d46]/50 text-[#f2c88b] truncate max-w-full">
              Hotspot: {data.hotspotName}
            </span>
          )}
          {data.orographicEffect > 0.22 && !data.isWater && (
            <span className="px-1.5 py-0.5 rounded-sm bg-[#4f8cc9]/20 border border-[#4f8cc9]/50 text-[#9bd0f8]">
              Chuva orográfica
            </span>
          )}
          {data.orographicEffect < -0.22 && !data.isWater && (
            <span className="px-1.5 py-0.5 rounded-sm bg-[#c78d46]/18 border border-[#c78d46]/45 text-[#e8be86]">
              Sombra de chuva
            </span>
          )}
          {data.volcanism > 0.35 && (
            <span className="px-1.5 py-0.5 rounded-sm bg-[#c78d46]/15 border border-[#c78d46]/40 text-[#e0b277]">
              Vulcanismo {Math.round(data.volcanism * 100)}%
            </span>
          )}
          {data.riverFlow > 0.56 && !data.isWater && (
            <span className="px-1.5 py-0.5 rounded-sm bg-[#4f8cc9]/15 border border-[#4f8cc9]/40 text-[#8fbbe6]">
              Rio
            </span>
          )}
        </div>
      )}
    </div>
  );
};
