export interface ModelAsset {
  version: string;
  filename: string;
  url: string;
  bytes: number;
  sha256: string;
}

export const KOKORO: ModelAsset;
export const KOKORO_ASSETS: ModelAsset[];
