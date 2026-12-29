import type { MapLayer, PlanetStats, TerritoryViewMode } from './types';

export interface LegendInfo {
  title: string;
  subtitle?: string;
  gradient?: string;
  minLabel?: string;
  midLabel?: string;
  maxLabel?: string;
  swatches?: { color: string; label: string }[];
}

export function getLayerLegend(
  layer: MapLayer,
  stats: PlanetStats | null,
  territoryViewMode: TerritoryViewMode = 'political',
): LegendInfo {
  switch (layer) {
    case 'satellite':
      return {
        title: 'Visão Natural (Satélite)',
        subtitle: 'Relevo sombreado, biomas, rios e oceanos',
        swatches: [
          { color: '#144484', label: 'Oceano' },
          { color: '#7a9e56', label: 'Planície' },
          { color: '#22623a', label: 'Floresta' },
          { color: '#d0b07a', label: 'Deserto' },
          { color: '#e2ecf4', label: 'Gelo / Neve' },
        ],
      };

    case 'elevation':
      return {
        title: 'Topografia & Batimetria',
        subtitle: 'Curvas de nível a cada 800 m',
        gradient:
          'linear-gradient(90deg, #061438 0%, #1862a2 30%, #76cede 44%, #2e8048 48%, #c4bc68 65%, #a87648 78%, #caccd4 92%, #f8faff 100%)',
        minLabel: stats ? `${(stats.deepestTrenchM / 1000).toFixed(1)} km` : '-6.8 km',
        midLabel: '0 m (Mar)',
        maxLabel: stats ? `+${(stats.highestPeakM / 1000).toFixed(1)} km` : '+5.6 km',
      };

    case 'infrared':
      return {
        title: 'Infravermelho Térmico (FLIR)',
        subtitle: 'Emissão térmica σT⁴ e zonas vulcânicas',
        // Scientific FLIR Ironbow thermal radiation color map
        gradient:
          // unslop-anything-ignore slop-gradient
          'linear-gradient(90deg, #080a1c 0%, #22125c 18%, #681a80 36%, #b63458 54%, #e86c28 70%, #f8be34 86%, #fcf8e0 100%)',
        minLabel: stats ? `${stats.minTempC.toFixed(0)} °C` : 'Frio',
        midLabel: stats ? `${stats.meanTempC.toFixed(0)} °C` : 'Médio',
        maxLabel: stats ? `${stats.maxTempC.toFixed(0)} °C` : 'Quente',
      };

    case 'water':
      return {
        title: 'Água, Ventos & Hidrologia',
        subtitle: 'Precipitação (mm/ano), ventos, chuva orográfica e rios',
        gradient:
          'linear-gradient(90deg, #051230 0%, #167cbc 34%, #4ad2e8 46%, #9c683e 52%, #c2a66a 66%, #629e76 80%, #164498 100%)',
        minLabel: 'Sombra / Seco',
        midLabel: 'Moderado',
        maxLabel: 'Orográfico / Rio',
      };

    case 'biomes':
      return {
        title: 'Biomas & Superfície',
        swatches: stats?.biomeBreakdown.slice(0, 6).map((b) => ({
          color: b.color,
          label: `${b.name} (${b.percentage.toFixed(1)}%)`,
        })) ?? [
          { color: '#144484', label: 'Oceano' },
          { color: '#3a763e', label: 'Floresta' },
          { color: '#d0b07a', label: 'Deserto' },
        ],
      };

    case 'tectonics':
      return {
        title: 'Placas Tectônicas',
        subtitle: stats
          ? `${stats.plateCount} placas, ${stats.hotspots?.length ?? 0} hotspots`
          : undefined,
        swatches: [
          { color: '#f43f5e', label: 'Convergente (Cordilheiras)' },
          { color: '#22d3ee', label: 'Divergente (Dorsais/Rift)' },
          { color: '#facc15', label: 'Vulcanismo / Hotspots' },
          { color: '#f5f8ff', label: 'Limite de Placa' },
        ],
      };

    case 'territories':
      if (territoryViewMode === 'life_frequency') {
        return {
          title: 'Frequência da Vida & Cidades',
          subtitle: 'Densidade populacional (hab/km²) sem luzes noturnas',
          gradient:
            'linear-gradient(90deg, #252c34 0%, #2c5e63 15%, #5ea666 38%, #e0be53 62%, #e67835 82%, #dc3258 100%)',
          minLabel: 'Inabitado',
          midLabel: 'Moderada',
          maxLabel: 'Polo Urbano',
          swatches: [
            { color: '#fbbf24', label: 'Capital / Metrópole' },
            { color: '#fb923c', label: 'Cidade Regional' },
            { color: '#7dd3fc', label: 'Povoado / Posto' },
          ],
        };
      }
      return {
        title: 'Territórios & Regiões',
        subtitle:
          stats && stats.territoryCount > 0
            ? `${stats.territoryCount} territórios (fronteiras naturais e políticas)`
            : 'Sem territórios (ative nas configurações se desejar)',
        swatches: [
          { color: '#fbbf24', label: 'Capital' },
          { color: '#fb923c', label: 'Cidade Regional' },
        ],
      };

    case 'atlas':
      return {
        title: 'Planisfério (Mapa-Múndi)',
        subtitle: 'Atlas físico (litoral, relevo e rios)',
        swatches: [
          { color: '#2a5e96', label: 'Oceano profundo' },
          { color: '#7fb3d8', label: 'Plataforma costeira' },
          { color: '#b7d49c', label: 'Planícies baixas' },
          { color: '#ebe2b8', label: 'Planaltos' },
          { color: '#b68462', label: 'Cordilheiras' },
          { color: '#f4f7fa', label: 'Gelo e neve' },
        ],
      };
  }
}
