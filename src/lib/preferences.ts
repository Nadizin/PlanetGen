import type { ProjectionType } from './types';

export type TextureQuality = 'balanced' | 'high';
export type SatelliteStyle = 'realistic' | 'classic';

export interface AppPreferences {
  autoApply: boolean;
  textureQuality: TextureQuality;
  satelliteStyle: SatelliteStyle;
  orbitalPostProcess: boolean;
  defaultProjection: ProjectionType;
}

const STORAGE_KEY = 'planetgen.prefs.v1';

export const DEFAULT_PREFERENCES: AppPreferences = {
  autoApply: false,
  textureQuality: 'high',
  satelliteStyle: 'realistic',
  orbitalPostProcess: true,
  defaultProjection: 'mollweide',
};

export function loadPreferences(): AppPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    return {
      autoApply:
        typeof parsed.autoApply === 'boolean' ? parsed.autoApply : DEFAULT_PREFERENCES.autoApply,
      textureQuality:
        parsed.textureQuality === 'balanced' || parsed.textureQuality === 'high'
          ? parsed.textureQuality
          : DEFAULT_PREFERENCES.textureQuality,
      satelliteStyle:
        parsed.satelliteStyle === 'realistic' || parsed.satelliteStyle === 'classic'
          ? parsed.satelliteStyle
          : DEFAULT_PREFERENCES.satelliteStyle,
      orbitalPostProcess:
        typeof parsed.orbitalPostProcess === 'boolean'
          ? parsed.orbitalPostProcess
          : DEFAULT_PREFERENCES.orbitalPostProcess,
      defaultProjection:
        parsed.defaultProjection === 'equirectangular' ||
        parsed.defaultProjection === 'robinson' ||
        parsed.defaultProjection === 'mollweide' ||
        parsed.defaultProjection === 'mercator' ||
        parsed.defaultProjection === 'natural_earth'
          ? parsed.defaultProjection
          : DEFAULT_PREFERENCES.defaultProjection,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: AppPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}
