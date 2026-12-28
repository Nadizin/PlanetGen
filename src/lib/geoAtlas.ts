import * as THREE from 'three';
import albedoAtlasUrl from '../assets/textures/geo_albedo_atlas.webp';
import normalAtlasUrl from '../assets/textures/geo_normal_atlas.webp';
import maskAtlasUrl from '../assets/textures/geo_mask_atlas.webp';

export const GEO_TILE_SIZE = 512;
export const GEO_COLS = 4;
export const GEO_ROWS = 2;
export const GEO_LAYER_COUNT = GEO_COLS * GEO_ROWS; // 8

export interface GeoAtlasData {
  tileSize: number;
  layerCount: number;
  /** Layer-packed RGBA8: R,G,B = normalized albedo, A = displacement height */
  albedoHeight: Uint8Array<ArrayBuffer>;
  /** Layer-packed RGBA8: R,G = OpenGL normal XY, B = roughness, A = AO */
  normalRoughAo: Uint8Array<ArrayBuffer>;
}

let cachedPromise: Promise<GeoAtlasData> | null = null;

function decodeImagePixels(url: string, expectedW: number, expectedH: number): Promise<Uint8ClampedArray> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = expectedW;
      canvas.height = expectedH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not create 2D context for texture atlas decode'));
        return;
      }
      ctx.drawImage(img, 0, 0, expectedW, expectedH);
      resolve(ctx.getImageData(0, 0, expectedW, expectedH).data);
    };
    img.onerror = () => reject(new Error(`Failed to load embedded texture atlas: ${url}`));
    img.src = url;
  });
}

/**
 * Decodes the 3 opaque RGB WebP atlases once in memory and repacks them into
 * two 512x512x8 RGBA8 texture array buffers shared by WebGL2 2D and Three.js 3D.
 */
export function loadGeoAtlasArrays(): Promise<GeoAtlasData> {
  if (cachedPromise) return cachedPromise;

  cachedPromise = (async () => {
    const atlasW = GEO_TILE_SIZE * GEO_COLS;
    const atlasH = GEO_TILE_SIZE * GEO_ROWS;

    const [albPixels, nrmPixels, mskPixels] = await Promise.all([
      decodeImagePixels(albedoAtlasUrl, atlasW, atlasH),
      decodeImagePixels(normalAtlasUrl, atlasW, atlasH),
      decodeImagePixels(maskAtlasUrl, atlasW, atlasH),
    ]);

    const layerStride = GEO_TILE_SIZE * GEO_TILE_SIZE * 4;
    const albedoHeight = new Uint8Array(layerStride * GEO_LAYER_COUNT);
    const normalRoughAo = new Uint8Array(layerStride * GEO_LAYER_COUNT);

    for (let layer = 0; layer < GEO_LAYER_COUNT; layer++) {
      const col = layer % GEO_COLS;
      const row = Math.floor(layer / GEO_COLS);
      const ox = col * GEO_TILE_SIZE;
      const oy = row * GEO_TILE_SIZE;
      const dstLayerOff = layer * layerStride;

      for (let y = 0; y < GEO_TILE_SIZE; y++) {
        const srcRowOff = ((oy + y) * atlasW + ox) * 4;
        const dstRowOff = dstLayerOff + y * GEO_TILE_SIZE * 4;
        for (let x = 0; x < GEO_TILE_SIZE; x++) {
          const si = srcRowOff + x * 4;
          const di = dstRowOff + x * 4;

          albedoHeight[di] = albPixels[si];
          albedoHeight[di + 1] = albPixels[si + 1];
          albedoHeight[di + 2] = albPixels[si + 2];
          albedoHeight[di + 3] = mskPixels[si]; // height / displacement

          normalRoughAo[di] = nrmPixels[si]; // normal X
          normalRoughAo[di + 1] = nrmPixels[si + 1]; // normal Y
          normalRoughAo[di + 2] = mskPixels[si + 1]; // roughness
          normalRoughAo[di + 3] = mskPixels[si + 2]; // AO
        }
      }
    }

    return {
      tileSize: GEO_TILE_SIZE,
      layerCount: GEO_LAYER_COUNT,
      albedoHeight,
      normalRoughAo,
    };
  })();

  return cachedPromise;
}

export function getWebGL2MaxAnisotropy(gl: WebGL2RenderingContext): number {
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (!ext) return 1;
  return Math.min(16, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number);
}

export function applyWebGL2Anisotropy(
  gl: WebGL2RenderingContext,
  target: number,
  anisotropy: number,
): void {
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (!ext) return;
  const max = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
  gl.texParameterf(target, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.max(1, Math.min(max, anisotropy)));
}

export function uploadGeoArraysToWebGL2(
  gl: WebGL2RenderingContext,
  data: GeoAtlasData,
  anisotropy: number,
): { albedoTex: WebGLTexture; pbrTex: WebGLTexture } {
  const upload = (buf: Uint8Array<ArrayBuffer>): WebGLTexture => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      gl.RGBA8,
      data.tileSize,
      data.tileSize,
      data.layerCount,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      buf,
    );
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    applyWebGL2Anisotropy(gl, gl.TEXTURE_2D_ARRAY, anisotropy);
    return tex;
  };

  return {
    albedoTex: upload(data.albedoHeight),
    pbrTex: upload(data.normalRoughAo),
  };
}

export function createThreeGeoArrayTextures(
  data: GeoAtlasData,
  anisotropy: number,
): { albedoTex: THREE.DataArrayTexture; pbrTex: THREE.DataArrayTexture } {
  const make = (buf: Uint8Array<ArrayBuffer>, isSrgb: boolean): THREE.DataArrayTexture => {
    const tex = new THREE.DataArrayTexture(buf, data.tileSize, data.tileSize, data.layerCount);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.max(1, anisotropy);
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    albedoTex: make(data.albedoHeight, false), // manual gamma handling inside GLSL3 shader
    pbrTex: make(data.normalRoughAo, false),
  };
}
