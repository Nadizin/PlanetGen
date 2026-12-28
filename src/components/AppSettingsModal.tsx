import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { AppPreferences, SatelliteStyle, TextureQuality } from '../lib/preferences';
import { PROJECTIONS, type ProjectionType } from '../lib/types';

interface AppSettingsModalProps {
  open: boolean;
  prefs: AppPreferences;
  onChange: (next: AppPreferences) => void;
  onClose: () => void;
}

export const AppSettingsModal: React.FC<AppSettingsModalProps> = ({
  open,
  prefs,
  onChange,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const update = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => {
    onChange({ ...prefs, [key]: value });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-settings-title"
    >
      <div className="w-full max-w-md bg-[#15191e] border border-[#2a313b] rounded shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a313b]">
          <h2 id="app-settings-title" className="text-sm font-semibold text-[#e6ebf1]">
            Configurações do programa
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded-sm text-[#95a0ae] hover:text-[#e6ebf1] hover:bg-[#1c2128] transition-colors"
            aria-label="Fechar configurações"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {/* Auto-apply toggle */}
          <label className="flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <div className="font-medium text-[#e6ebf1]">
                Aplicar alterações automaticamente
              </div>
              <div className="text-[11px] text-[#95a0ae] mt-0.5 leading-snug">
                Regenera o planeta ao mudar parâmetros com espera de 300 ms para evitar travar
                enquanto arrasta controles.
              </div>
            </div>
            <input
              type="checkbox"
              checked={prefs.autoApply}
              onChange={(e) => update('autoApply', e.target.checked)}
              className="mt-0.5 shrink-0 accent-[#4f8cc9]"
            />
          </label>

          {/* Satellite Style */}
          <div className="pt-3 border-t border-[#2a313b]">
            <div className="font-medium text-[#e6ebf1] mb-1">Visual da camada Satélite</div>
            <div className="text-[11px] text-[#95a0ae] mb-2 leading-snug">
              Alterne entre o novo renderizador PBR com texturas reais e o visual clássico anterior.
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'realistic', label: 'Satélite PBR (Novo)', desc: 'Atlas CC0 e shader GPU' },
                  { id: 'classic', label: 'Satélite Clássico (Antigo)', desc: 'Renderização anterior' },
                ] as { id: SatelliteStyle; label: string; desc: string }[]
              ).map((opt) => {
                const active = prefs.satelliteStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => update('satelliteStyle', opt.id)}
                    className={`text-left px-2.5 py-2 rounded-sm border transition-colors ${
                      active
                        ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1]'
                        : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
                    }`}
                  >
                    <div className="font-medium">{opt.label}</div>
                    <div className="text-[10px] text-[#6c7785] mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Texture / GPU Quality */}
          <div className="pt-3 border-t border-[#2a313b]">
            <div className="font-medium text-[#e6ebf1] mb-1">Qualidade das texturas / GPU</div>
            <div className="text-[11px] text-[#95a0ae] mb-2 leading-snug">
              Controla quando o Hex-Tiling anti-repetição ativa e o nível de filtragem
              anisotrópica no mapa 2D e no planeta 3D.
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'balanced', label: 'Equilibrado', desc: 'Aniso 4×, Hex em zoom alto' },
                  { id: 'high', label: 'Alto', desc: 'Aniso máx., Hex progressivo' },
                ] as { id: TextureQuality; label: string; desc: string }[]
              ).map((opt) => {
                const active = prefs.textureQuality === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => update('textureQuality', opt.id)}
                    className={`text-left px-2.5 py-2 rounded-sm border transition-colors ${
                      active
                        ? 'bg-[#1c2128] border-[#4f8cc9] text-[#e6ebf1]'
                        : 'bg-[#0f1215] border-[#2a313b] text-[#95a0ae] hover:text-[#e6ebf1]'
                    }`}
                  >
                    <div className="font-medium">{opt.label}</div>
                    <div className="text-[10px] text-[#6c7785] mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Orbital Post-Processing */}
          <label className="pt-3 border-t border-[#2a313b] flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <div className="font-medium text-[#e6ebf1]">Pós-processamento orbital</div>
              <div className="text-[11px] text-[#95a0ae] mt-0.5 leading-snug">
                Aplica curva tonal ACES, gradação de cores estilo satélite e névoa atmosférica
                proporcional à pressão (desligado em mundos sem atmosfera).
              </div>
            </div>
            <input
              type="checkbox"
              checked={prefs.orbitalPostProcess}
              onChange={(e) => update('orbitalPostProcess', e.target.checked)}
              className="mt-0.5 shrink-0 accent-[#4f8cc9]"
            />
          </label>

          {/* Default 2D Projection */}
          <div className="pt-3 border-t border-[#2a313b]">
            <label className="block font-medium text-[#e6ebf1] mb-1.5">
              Projeção 2D padrão ao abrir
            </label>
            <select
              value={prefs.defaultProjection}
              onChange={(e) => update('defaultProjection', e.target.value as ProjectionType)}
              className="w-full bg-[#0f1215] border border-[#2a313b] rounded px-2.5 py-1.5 text-xs text-[#e6ebf1]"
            >
              {PROJECTIONS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="px-4 py-2.5 border-t border-[#2a313b] bg-[#12161a] flex items-center justify-between">
          <span className="text-[11px] text-[#6c7785]">Salvo automaticamente neste computador</span>
          <button
            onClick={onClose}
            className="px-3 py-1 rounded-sm bg-[#4f8cc9] hover:bg-[#629dd6] text-[#0b1118] text-xs font-semibold transition-colors"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
};
