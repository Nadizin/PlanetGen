import { lazy, Suspense, useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Loader2 } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { ControlPanel } from './components/ControlPanel';
import { PlanetStatsPanel } from './components/PlanetStatsPanel';
import { Map2DCanvas } from './components/Map2DCanvas';
import { PointInspectorHud } from './components/PointInspectorHud';

const Globe3DCanvas = lazy(() =>
  import('./components/Globe3DCanvas').then((m) => ({ default: m.Globe3DCanvas })),
);
import { AppSettingsModal } from './components/AppSettingsModal';
import { ExportModal } from './components/ExportModal';
import {
  fetchAuxTextureRgba,
  fetchLayerRgba,
  generatePlanet,
  getHistory,
  inspectPoint,
} from './lib/api';
import { renderAndSaveExport, type ExportOptions } from './lib/exportMap';
import {
  loadPreferences,
  savePreferences,
  type AppPreferences,
  type SatelliteStyle,
} from './lib/preferences';
import {
  DEFAULT_CONFIG,
  MAP_LAYERS,
  type GenerationConfig,
  type HistorySummary,
  type MapLayer,
  type PlanetStats,
  type PointInspection,
  type ProjectionType,
  type TerritoryInfo,
  type TerritoryViewMode,
  type ViewMode,
} from './lib/types';

interface PlanetPointInspectorProps {
  stats: PlanetStats | null;
  pinnedCoord: { lat: number; lon: number } | null;
  onClearPin: () => void;
  onHoverRef: MutableRefObject<((coord: { lat: number; lon: number } | null) => void) | null>;
}

/** Isolates high-frequency hover inspection state so moving the mouse never re-renders <App>. */
function PlanetPointInspector({
  stats,
  pinnedCoord,
  onClearPin,
  onHoverRef,
}: PlanetPointInspectorProps) {
  const [inspection, setInspection] = useState<PointInspection | null>(null);
  const throttleRef = useRef(0);

  const queryCoord = useCallback(
    async (coord: { lat: number; lon: number } | null, force = false) => {
      if (!coord || !stats) {
        if (!pinnedCoord) setInspection(null);
        return;
      }
      const now = performance.now();
      if (!force && now - throttleRef.current < 32) return;
      throttleRef.current = now;
      try {
        const data = await inspectPoint(coord.lat, coord.lon);
        setInspection(data);
      } catch {
        // ignore transient hover lookup error
      }
    },
    [stats, pinnedCoord],
  );

  useEffect(() => {
    onHoverRef.current = (coord) => {
      if (pinnedCoord) return;
      queryCoord(coord);
    };
    return () => {
      onHoverRef.current = null;
    };
  }, [onHoverRef, pinnedCoord, queryCoord]);

  useEffect(() => {
    if (pinnedCoord && stats) {
      queryCoord(pinnedCoord, true);
    } else if (!pinnedCoord) {
      setInspection(null);
    }
  }, [pinnedCoord, stats, queryCoord]);

  return (
    <PointInspectorHud
      data={inspection}
      pinned={pinnedCoord !== null}
      onClearPin={onClearPin}
    />
  );
}

export function App() {
  const [prefs, setPrefs] = useState<AppPreferences>(() => loadPreferences());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [config, setConfig] = useState<GenerationConfig>(DEFAULT_CONFIG);
  const [appliedConfigJson, setAppliedConfigJson] = useState<string | null>(null);
  const [stats, setStats] = useState<PlanetStats | null>(null);
  const [texSize, setTexSize] = useState({ width: 0, height: 0 });
  const [activeLayerRgba, setActiveLayerRgba] = useState<Uint8Array | null>(null);
  const [auxTextures, setAuxTextures] = useState<{
    heightmap: Uint8Array | null;
    normalmap: Uint8Array | null;
    clouds: Uint8Array | null;
    specular: Uint8Array | null;
    physA: Uint8Array | null;
    physB: Uint8Array | null;
    lifeFrequency: Uint8Array | null;
    cityLights: Uint8Array | null;
  }>({
    heightmap: null,
    normalmap: null,
    clouds: null,
    specular: null,
    physA: null,
    physB: null,
    lifeFrequency: null,
    cityLights: null,
  });

  const layerCacheRef = useRef<Partial<Record<MapLayer, Uint8Array>>>({});
  const generationIdRef = useRef(0);

  const [history, setHistory] = useState<HistorySummary[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('2d');
  const [projection, setProjection] = useState<ProjectionType>(() => loadPreferences().defaultProjection);
  const [layer, setLayer] = useState<MapLayer>('satellite');
  const [territoryViewMode, setTerritoryViewMode] = useState<TerritoryViewMode>('political');
  const [showClouds, setShowClouds] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showWind, setShowWind] = useState(true);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lon: number; ts: number } | null>(
    null,
  );
  const [pinnedCoord, setPinnedCoord] = useState<{ lat: number; lon: number } | null>(null);
  const onHoverRef = useRef<((coord: { lat: number; lon: number } | null) => void) | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2600);
  }, []);

  const loadLayer = useCallback(async (targetLayer: MapLayer, genId: number) => {
    const cached = layerCacheRef.current[targetLayer];
    if (cached) {
      if (genId === generationIdRef.current) setActiveLayerRgba(cached);
      return;
    }
    const bytes = await fetchLayerRgba(targetLayer);
    if (genId !== generationIdRef.current) return;
    layerCacheRef.current[targetLayer] = bytes;
    setActiveLayerRgba(bytes);
  }, []);

  const runGenerate = useCallback(
    async (overrideConfig?: GenerationConfig) => {
      const cfg = overrideConfig ?? config;
      setGenerating(true);
      setErrorMsg(null);
      const genId = ++generationIdRef.current;

      try {
        const res = await generatePlanet(cfg);
        if (genId !== generationIdRef.current) return;

        layerCacheRef.current = {};
        setConfig(res.config);
        setAppliedConfigJson(JSON.stringify(res.config));
        setStats(res.stats);
        setTexSize({ width: res.width, height: res.height });
        setPinnedCoord(null);

        const need3d = viewMode === '3d';
        const needLife = layer === 'territories' && territoryViewMode === 'life_frequency';

        const [layerBytes, nm, cl, sp, pa, pb, hm, clt, lf, hist] = await Promise.all([
          fetchLayerRgba(layer),
          fetchAuxTextureRgba('normalmap'),
          fetchAuxTextureRgba('clouds'),
          fetchAuxTextureRgba('specular'),
          fetchAuxTextureRgba('phys_a'),
          fetchAuxTextureRgba('phys_b'),
          need3d ? fetchAuxTextureRgba('heightmap') : Promise.resolve(null),
          need3d ? fetchAuxTextureRgba('city_lights') : Promise.resolve(null),
          needLife ? fetchAuxTextureRgba('life_frequency') : Promise.resolve(null),
          getHistory(),
        ]);

        if (genId !== generationIdRef.current) return;
        layerCacheRef.current[layer] = layerBytes;
        setActiveLayerRgba(layerBytes);
        setAuxTextures({
          heightmap: hm,
          normalmap: nm,
          clouds: cl,
          specular: sp,
          physA: pa,
          physB: pb,
          lifeFrequency: lf,
          cityLights: clt,
        });
        setHistory(hist);
      } catch (err) {
        if (genId === generationIdRef.current) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (genId === generationIdRef.current) setGenerating(false);
      }
    },
    [config, layer, viewMode, territoryViewMode],
  );

  // Lazy-fetch 3D-only textures (heightmap & city lights) when entering 3D mode
  useEffect(() => {
    if (viewMode !== '3d' || !stats) return;
    const needHm = !auxTextures.heightmap;
    const needCl = !auxTextures.cityLights;
    if (!needHm && !needCl) return;
    const genId = generationIdRef.current;
    Promise.all([
      needHm ? fetchAuxTextureRgba('heightmap') : Promise.resolve(null),
      needCl ? fetchAuxTextureRgba('city_lights') : Promise.resolve(null),
    ])
      .then(([hm, clt]) => {
        if (genId !== generationIdRef.current) return;
        setAuxTextures((prev) => ({
          ...prev,
          heightmap: hm ?? prev.heightmap,
          cityLights: clt ?? prev.cityLights,
        }));
      })
      .catch(() => {
        // ignore transient fetch error
      });
  }, [viewMode, stats, auxTextures.heightmap, auxTextures.cityLights]);

  // Lazy-fetch life frequency texture when switching to life_frequency mode
  useEffect(() => {
    if (layer !== 'territories' || territoryViewMode !== 'life_frequency' || !stats) return;
    if (auxTextures.lifeFrequency) return;
    const genId = generationIdRef.current;
    fetchAuxTextureRgba('life_frequency')
      .then((lf) => {
        if (genId !== generationIdRef.current) return;
        setAuxTextures((prev) => ({ ...prev, lifeFrequency: lf }));
      })
      .catch(() => {
        // ignore transient fetch error
      });
  }, [layer, territoryViewMode, stats, auxTextures.lifeFrequency]);

  const handleUpdatePrefs = useCallback((next: AppPreferences) => {
    setPrefs(next);
    savePreferences(next);
  }, []);

  const handleSatelliteStyleChange = useCallback((satelliteStyle: SatelliteStyle) => {
    setPrefs((prev) => {
      const next = { ...prev, satelliteStyle };
      savePreferences(next);
      return next;
    });
  }, []);

  const isDirty = appliedConfigJson !== null && JSON.stringify(config) !== appliedConfigJson;

  // Debounced auto-apply (300 ms) using generationIdRef to discard stale requests
  useEffect(() => {
    if (!prefs.autoApply || !isDirty) return;
    const timer = window.setTimeout(() => {
      runGenerate(config);
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, prefs.autoApply, isDirty]);

  // Initial random habitable planet on startup
  useEffect(() => {
    const initialSeed = Math.floor(Math.random() * 900_000) + 10_000;
    runGenerate({ ...DEFAULT_CONFIG, seed: initialSeed });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLayerChange = useCallback(
    (next: MapLayer) => {
      setLayer(next);
      if (stats) {
        loadLayer(next, generationIdRef.current).catch((err) => setErrorMsg(String(err)));
      }
    },
    [stats, loadLayer],
  );

  const handleRandomize = useCallback(() => {
    const nextSeed = Math.floor(Math.random() * 9_000_000_000) + 1;
    runGenerate({ ...config, seed: nextSeed });
  }, [config, runGenerate]);

  const handleBatchGenerate = useCallback(async () => {
    setGenerating(true);
    setErrorMsg(null);
    try {
      let lastCfg = config;
      for (let i = 0; i < 4; i++) {
        const s = Math.floor(Math.random() * 9_000_000_000) + 1;
        lastCfg = { ...config, seed: s };
        await generatePlanet(lastCfg);
      }
      await runGenerate(lastCfg);
      showToast('4 novos planetas adicionados à Galeria.');
    } catch (err) {
      setErrorMsg(String(err));
      setGenerating(false);
    }
  }, [config, runGenerate, showToast]);

  const handleSelectHistory = useCallback(
    (item: HistorySummary) => {
      runGenerate(item.config);
    },
    [runGenerate],
  );

  const handleExportConfirm = useCallback(
    async (opts: ExportOptions) => {
      if (!stats) return;
      setExporting(true);
      setErrorMsg(null);
      try {
        let targetRgba =
          opts.layer === 'territories' && opts.territoryViewMode === 'life_frequency'
            ? auxTextures.lifeFrequency
            : layerCacheRef.current[opts.layer];
        if (!targetRgba) {
          targetRgba =
            opts.layer === 'territories' && opts.territoryViewMode === 'life_frequency'
              ? await fetchAuxTextureRgba('life_frequency')
              : await fetchLayerRgba(opts.layer);
          if (!(opts.layer === 'territories' && opts.territoryViewMode === 'life_frequency')) {
            layerCacheRef.current[opts.layer] = targetRgba;
          }
        }
        const saved = await renderAndSaveExport(opts, {
          stats,
          texWidth: texSize.width,
          texHeight: texSize.height,
          layerRgba: targetRgba,
          cloudsRgba: auxTextures.clouds,
          specularRgba: auxTextures.specular,
          normalmapRgba: auxTextures.normalmap,
          physARgba: auxTextures.physA,
          physBRgba: auxTextures.physB,
        });
        if (saved) {
          setExportOpen(false);
          showToast(`Mapa salvo em ${saved}`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setExporting(false);
      }
    },
    [stats, texSize, auxTextures, showToast],
  );

  const handleFocusTerritory = useCallback((t: TerritoryInfo) => {
    setFocusTarget({ lat: t.capitalLat, lon: t.capitalLon, ts: Date.now() });
  }, []);

  const handleFocusCoord = useCallback((lat: number, lon: number) => {
    setFocusTarget({ lat, lon, ts: Date.now() });
  }, []);

  const handleEnableColonies = useCallback(() => {
    const updated = { ...config, enableTerritories: true, forceTerritories: true };
    setConfig(updated);
    runGenerate(updated);
  }, [config, runGenerate]);

  const handleHoverCoord = useCallback((coord: { lat: number; lon: number } | null) => {
    onHoverRef.current?.(coord);
  }, []);

  const handlePinCoord = useCallback((coord: { lat: number; lon: number } | null) => {
    setPinnedCoord(coord);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      const idx = Number(e.key);
      if (idx >= 1 && idx <= MAP_LAYERS.length) {
        handleLayerChange(MAP_LAYERS[idx - 1].id);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        setViewMode((v) => (v === '2d' ? '3d' : '2d'));
      } else if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey) {
        handleRandomize();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleLayerChange, handleRandomize]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0f1215] text-[#e6ebf1] overflow-hidden">
      <TopBar
        stats={stats}
        seed={stats?.seed ?? config.seed}
        viewMode={viewMode}
        projection={projection}
        layer={layer}
        territoryViewMode={territoryViewMode}
        satelliteStyle={prefs.satelliteStyle}
        showClouds={showClouds}
        showGrid={showGrid}
        showLabels={showLabels}
        showWind={showWind}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        generating={generating}
        onChangeViewMode={setViewMode}
        onChangeProjection={setProjection}
        onChangeLayer={handleLayerChange}
        onChangeTerritoryViewMode={setTerritoryViewMode}
        onChangeSatelliteStyle={handleSatelliteStyleChange}
        onToggleClouds={() => setShowClouds((v) => !v)}
        onToggleGrid={() => setShowGrid((v) => !v)}
        onToggleLabels={() => setShowLabels((v) => !v)}
        onToggleWind={() => setShowWind((v) => !v)}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onRandomize={handleRandomize}
        onExportPng={() => setExportOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {leftOpen && (
          <ControlPanel
            config={config}
            history={history}
            generating={generating}
            isDirty={isDirty}
            autoApply={prefs.autoApply}
            activeSeed={stats?.seed ?? null}
            onChangeConfig={setConfig}
            onGenerate={runGenerate}
            onBatchGenerate={handleBatchGenerate}
            onSelectHistory={handleSelectHistory}
          />
        )}

        <main className="relative flex-1 min-w-0 min-h-0 bg-[#0f1215]">
          {viewMode === '2d' ? (
            <Map2DCanvas
              layerRgba={
                layer === 'territories' && territoryViewMode === 'life_frequency'
                  ? auxTextures.lifeFrequency ?? activeLayerRgba
                  : activeLayerRgba
              }
              heightmapRgba={auxTextures.heightmap}
              normalmapRgba={auxTextures.normalmap}
              specularRgba={auxTextures.specular}
              cloudsRgba={auxTextures.clouds}
              physARgba={auxTextures.physA}
              physBRgba={auxTextures.physB}
              texWidth={texSize.width}
              texHeight={texSize.height}
              layer={layer}
              territoryViewMode={territoryViewMode}
              satelliteStyle={prefs.satelliteStyle}
              projection={projection}
              showClouds={showClouds}
              showGrid={showGrid}
              showLabels={showLabels}
              showWind={showWind}
              textureQuality={prefs.textureQuality}
              orbitalPostProcess={prefs.orbitalPostProcess}
              stats={stats}
              focusTarget={focusTarget}
              pinnedCoord={pinnedCoord}
              onHoverCoord={handleHoverCoord}
              onPinCoord={handlePinCoord}
              onSwitchTo3D={() => setViewMode('3d')}
            />
          ) : (
            <Suspense
              fallback={
                <div className="h-full w-full flex items-center justify-center bg-[#0c0f14] text-xs text-[#95a0ae] gap-2">
                  <Loader2 className="w-4 h-4 text-[#4f8cc9] animate-spin" />
                  Carregando visualizador 3D...
                </div>
              }
            >
              <Globe3DCanvas
                layerRgba={
                  layer === 'territories' && territoryViewMode === 'life_frequency'
                    ? auxTextures.lifeFrequency ?? activeLayerRgba
                    : activeLayerRgba
                }
                heightmapRgba={auxTextures.heightmap}
                normalmapRgba={auxTextures.normalmap}
                specularRgba={auxTextures.specular}
                cloudsRgba={auxTextures.clouds}
                physARgba={auxTextures.physA}
                physBRgba={auxTextures.physB}
                cityLightsRgba={auxTextures.cityLights}
                texWidth={texSize.width}
                texHeight={texSize.height}
                layer={layer}
                territoryViewMode={territoryViewMode}
                satelliteStyle={prefs.satelliteStyle}
                showClouds={showClouds}
                textureQuality={prefs.textureQuality}
                orbitalPostProcess={prefs.orbitalPostProcess}
                stats={stats}
                focusTarget={focusTarget}
                onHoverCoord={handleHoverCoord}
                onPinCoord={handlePinCoord}
                onSwitchTo2D={() => setViewMode('2d')}
              />
            </Suspense>
          )}

          <PlanetPointInspector
            stats={stats}
            pinnedCoord={pinnedCoord}
            onClearPin={() => handlePinCoord(null)}
            onHoverRef={onHoverRef}
          />

          {generating && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#15191e]/95 border border-[#2a313b] rounded px-3 py-1.5 text-xs text-[#e6ebf1] flex items-center gap-2 shadow-lg">
              <Loader2 className="w-3.5 h-3.5 text-[#4f8cc9] animate-spin motion-reduce:animate-none" />
              Simulando relevo, clima e territórios...
            </div>
          )}

          {errorMsg && (
            <div className="absolute top-12 left-1/2 -translate-x-1/2 max-w-md bg-[#2a1919] border border-[#c95d5d]/60 text-[#f3d4d4] rounded px-4 py-2 text-xs shadow-xl">
              {errorMsg}
            </div>
          )}

          {toastMsg && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-[#15241c] border border-[#4a9d74]/60 text-[#d8f1e4] rounded px-4 py-1.5 text-xs shadow-xl">
              {toastMsg}
            </div>
          )}
        </main>

        {rightOpen && (
          <PlanetStatsPanel
            stats={stats}
            activeLayer={layer}
            projection={projection}
            territoryViewMode={territoryViewMode}
            onChangeTerritoryViewMode={setTerritoryViewMode}
            onFocusTerritory={handleFocusTerritory}
            onFocusCoord={handleFocusCoord}
            onEnableColonies={handleEnableColonies}
          />
        )}
      </div>

      <AppSettingsModal
        open={settingsOpen}
        prefs={prefs}
        onChange={handleUpdatePrefs}
        onClose={() => setSettingsOpen(false)}
      />

      <ExportModal
        open={exportOpen}
        defaultLayer={layer}
        defaultTerritoryViewMode={territoryViewMode}
        defaultSatelliteStyle={prefs.satelliteStyle}
        defaultProjection={projection}
        defaultClouds={showClouds}
        defaultGrid={showGrid}
        defaultLabels={showLabels}
        defaultWind={showWind}
        defaultPostProcess={prefs.orbitalPostProcess}
        textureQuality={prefs.textureQuality}
        exporting={exporting}
        onExport={handleExportConfirm}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}

export default App;
