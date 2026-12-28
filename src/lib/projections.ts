import type { ProjectionType } from './types';

export interface MapNormCoord {
  /** Normalized map x in [-1, 1] (aspect 2:1 when projected) */
  nx: number;
  /** Normalized map y in [-1, 1], +1 = North, -1 = South */
  ny: number;
}

/**
 * Forward projection matching our WebGL2 map fragment shader.
 * Returns normalized coords in [-1, 1] x [-1, 1] relative to the 2:1 world quad.
 */
export function forwardProject(
  latDeg: number,
  lonDeg: number,
  proj: ProjectionType,
): MapNormCoord | null {
  const lat = Math.max(-89.99, Math.min(89.99, latDeg));
  const lon = ((lonDeg + 180) % 360 + 360) % 360 - 180;
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;

  switch (proj) {
    case 'equirectangular':
      return {
        nx: lon / 180,
        ny: lat / 90,
      };

    case 'mercator': {
      const clamped = Math.max(-82, Math.min(82, lat));
      const p = (clamped * Math.PI) / 180;
      const y = Math.log(Math.tan(Math.PI / 4 + p / 2));
      const maxMerc = Math.log(Math.tan(Math.PI / 4 + (82 * Math.PI) / 360));
      return {
        nx: lon / 180,
        ny: y / maxMerc,
      };
    }

    case 'mollweide': {
      // Solve 2*theta + sin(2*theta) = pi*sin(phi) via Newton-Raphson
      let theta = phi;
      const target = Math.PI * Math.sin(phi);
      for (let i = 0; i < 6; i++) {
        const d = 2 * theta + Math.sin(2 * theta) - target;
        const dp = 2 + 2 * Math.cos(2 * theta);
        if (Math.abs(dp) < 1e-6) break;
        theta -= d / dp;
      }
      const nx = (lam / Math.PI) * Math.cos(theta);
      const ny = Math.sin(theta);
      return { nx, ny };
    }

    case 'robinson': {
      // Smooth analytical approximation matching the GLSL shader exactly
      const absPhi = Math.abs(phi) / (Math.PI / 2); // 0..1
      const yCurve = absPhi * (1.0145 - 0.045 * absPhi * absPhi + 0.0305 * Math.pow(absPhi, 4));
      const xScale = 1.0 - 0.056 * absPhi - 0.312 * absPhi * absPhi - 0.098 * Math.pow(absPhi, 4);
      const nx = (lam / Math.PI) * Math.max(0.5322, xScale);
      const ny = Math.sign(phi) * Math.min(1.0, yCurve);
      return { nx, ny };
    }

    case 'natural_earth': {
      // Tom Patterson's Natural Earth polynomial projection (classic world planisfério)
      const p2 = phi * phi;
      const p4 = p2 * p2;
      const l = 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4));
      const d = 1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4));
      // Normalize to [-1, 1] x [-1, 1] matching 2:1 quad (max x = 0.8707*PI = 2.7354, max y at PI/2 = 1.4223)
      const nx = (lam * l) / (0.8707 * Math.PI);
      const ny = (phi * d) / 1.4223;
      return { nx, ny };
    }
  }
}

/**
 * Inverse projection matching our WebGL2 map fragment shader pixel-for-pixel.
 * Returns { lat, lon } in degrees, or null if outside globe bounds.
 */
export function inverseProject(
  nx: number,
  ny: number,
  proj: ProjectionType,
): { lat: number; lon: number } | null {
  if (Math.abs(ny) > 1.0) return null;

  switch (proj) {
    case 'equirectangular': {
      const wrappedNx = ((nx + 1) % 2 + 2) % 2 - 1;
      return {
        lat: ny * 90,
        lon: wrappedNx * 180,
      };
    }

    case 'mercator': {
      const maxMerc = Math.log(Math.tan(Math.PI / 4 + (82 * Math.PI) / 360));
      const y = ny * maxMerc;
      const phi = 2 * Math.atan(Math.exp(y)) - Math.PI / 2;
      const wrappedNx = ((nx + 1) % 2 + 2) % 2 - 1;
      return {
        lat: (phi * 180) / Math.PI,
        lon: wrappedNx * 180,
      };
    }

    case 'mollweide': {
      if (nx * nx + ny * ny > 1.0) return null;
      const theta = Math.asin(Math.max(-1, Math.min(1, ny)));
      const cosT = Math.cos(theta);
      if (Math.abs(cosT) < 1e-5) {
        return { lat: ny >= 0 ? 90 : -90, lon: 0 };
      }
      const sinPhi = Math.max(
        -1,
        Math.min(1, (2 * theta + Math.sin(2 * theta)) / Math.PI),
      );
      const lat = (Math.asin(sinPhi) * 180) / Math.PI;
      const lon = (nx / cosT) * 180;
      if (Math.abs(lon) > 180) return null;
      return { lat, lon };
    }

    case 'robinson': {
      const absNy = Math.abs(ny);
      // Invert yCurve(u) via 5 Newton steps
      let u = absNy;
      for (let i = 0; i < 5; i++) {
        const u2 = u * u;
        const u4 = u2 * u2;
        const f = u * (1.0145 - 0.045 * u2 + 0.0305 * u4) - absNy;
        const fp = 1.0145 - 0.135 * u2 + 0.1525 * u4;
        u = Math.max(0, Math.min(1, u - f / Math.max(0.2, fp)));
      }
      const xScale = Math.max(0.5322, 1.0 - 0.056 * u - 0.312 * u * u - 0.098 * Math.pow(u, 4));
      if (Math.abs(nx) > xScale) return null;
      const lon = (nx / xScale) * 180;
      const lat = Math.sign(ny) * u * 90;
      return { lat, lon };
    }

    case 'natural_earth': {
      const targetY = ny * 1.4223;
      let phi = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, ny * (Math.PI / 2)));
      for (let i = 0; i < 6; i++) {
        const p2 = phi * phi;
        const p4 = p2 * p2;
        const d = 1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4));
        const dp =
          1.007226 +
          p2 * (0.045255 + p4 * (-0.311325 + 0.259866 * p2 - 0.065076 * p4));
        phi = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, phi - (phi * d - targetY) / Math.max(0.4, dp)));
      }
      const p2 = phi * phi;
      const p4 = p2 * p2;
      const l = 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4));
      const xMax = l / 0.8707;
      if (Math.abs(nx) > xMax) return null;
      const lon = (nx / xMax) * 180;
      const lat = (phi * 180) / Math.PI;
      return { lat, lon };
    }
  }
}

export function formatCoord(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'L' : 'O';
  return `${Math.abs(lat).toFixed(1)}° ${ns}, ${Math.abs(lon).toFixed(1)}° ${ew}`;
}
