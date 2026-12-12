import { IMAGE_ENDPOINT } from '../constants';

export const imageConfigDefault = {
  deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
  imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  path: IMAGE_ENDPOINT,
  loader: 'default' as const,
  loaderFile: '',
  domains: [] as string[],
  disableStaticImages: false,
  minimumCacheTTL: 60,
  formats: ['image/webp'] as const,
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'inline' as const,
  remotePatterns: [],
  unoptimized: false,
};

/** Read an env flag without assuming a `process` global (browser bundles). */
function readEnv(read: () => string | undefined): string | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function envDisablesImageOptimization(): boolean {
  return (
    readEnv(() => process.env.VISTA_IMAGES_UNOPTIMIZED) === '1' ||
    readEnv(() => process.env.VISTA_DEPLOY_OUTPUT) === 'static' ||
    readEnv(() => process.env.CF_PAGES) === '1' ||
    readEnv(() => process.env.NETLIFY) === 'true'
  );
}

/** Merge defaults with build-time env (`VISTA_IMAGES_UNOPTIMIZED`, static deploy). */
export function resolveRuntimeImageConfig(overrides?: ImageConfig): ImageConfigComplete {
  return {
    ...imageConfigDefault,
    ...overrides,
    unoptimized:
      overrides?.unoptimized === true ||
      imageConfigDefault.unoptimized ||
      envDisablesImageOptimization(),
  };
}

export type ImageConfigComplete = typeof imageConfigDefault;
export type ImageConfig = Partial<ImageConfigComplete>;
export const VALID_LOADERS = ['default', 'imgix', 'cloudinary', 'akamai', 'custom'] as const;
export type LoaderValue = (typeof VALID_LOADERS)[number];
