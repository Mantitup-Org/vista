import { ImageConfigComplete, imageConfigDefault } from './image-config';
import { ImageLoader, defaultLoader as vistaDefaultLoader } from './image-loader';
import React from 'react';

export type PlaceholderValue = 'blur' | 'empty';

export type ImageProps = React.ImgHTMLAttributes<HTMLImageElement> & {
  src: string;
  alt: string;
  width?: number | string;
  height?: number | string;
  fill?: boolean;
  loader?: ImageLoader;
  quality?: number | string;
  priority?: boolean;
  unoptimized?: boolean;
  placeholder?: PlaceholderValue;
  blurDataURL?: string;
  onLoadingComplete?: (result: { naturalWidth: number; naturalHeight: number }) => void;
};

type ImgProps = React.ImgHTMLAttributes<HTMLImageElement> & {
  width?: number;
  height?: number;
  srcSet?: string;
};

/**
 * Read an env flag without assuming a `process` global.
 *
 * Client bundles only inline the `process.env.*` keys the bundler defines; any other
 * access throws `ReferenceError: process is not defined` in the browser. Each read is
 * a literal `process.env.X` expression so DefinePlugin can still inline it.
 */
function readEnv(read: () => string | undefined): string | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** True when the build or host has no `/_vista/image` optimizer available. */
export function isStaticImageHost(): boolean {
  return (
    readEnv(() => process.env.VISTA_DEPLOY_OUTPUT) === 'static' ||
    readEnv(() => process.env.VISTA_IMAGES_UNOPTIMIZED) === '1' ||
    readEnv(() => process.env.CF_PAGES) === '1' ||
    readEnv(() => process.env.NETLIFY) === 'true'
  );
}

function isVercelStaticBuild(): boolean {
  if (typeof window !== 'undefined') return false;
  return (
    readEnv(() => process.env.VERCEL) === '1' ||
    typeof readEnv(() => process.env.VERCEL_URL) === 'string'
  );
}

function toInt(value: number | string | undefined): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function allSizes(config: ImageConfigComplete): number[] {
  return [...new Set([...config.imageSizes, ...config.deviceSizes])].sort((a, b) => a - b);
}

/** Smallest configured size that is at least `target` (or the largest available). */
function snapUp(target: number, sizes: number[]): number {
  return sizes.find((size) => size >= target) ?? sizes[sizes.length - 1];
}

type SrcSetPlan = { widths: number[]; kind: 'w' | 'x' };

/**
 * Next-compatible srcSet planning:
 *  - fixed `width` without `sizes`: 1x / 2x density descriptors, so a 100px logo does
 *    not advertise 3840px candidates the browser would pick for a 100vw slot;
 *  - `sizes` or `fill`: width descriptors across every configured size.
 */
function planSrcSet(
  width: number | undefined,
  sizes: string | undefined,
  fill: boolean | undefined,
  config: ImageConfigComplete
): SrcSetPlan {
  const candidates = allSizes(config);
  if (sizes || fill || width === undefined) {
    return { widths: candidates, kind: 'w' };
  }
  const widths = [...new Set([width, width * 2].map((w) => snapUp(w, candidates)))];
  return { widths, kind: 'x' };
}

export function getImgProps(
  props: ImageProps,
  config: ImageConfigComplete = imageConfigDefault,
  defaultLoader: ImageLoader = vistaDefaultLoader
): ImgProps {
  const {
    src,
    alt,
    width,
    height,
    fill,
    loader = defaultLoader,
    quality,
    priority,
    unoptimized,
    style,
    sizes,
    className,
    loading,
    placeholder: _placeholder,
    blurDataURL: _blurDataURL,
    onLoadingComplete: _onLoadingComplete,
    ...rest
  } = props;

  // Fill defaults come first so an explicit `style` (e.g. objectFit: 'contain') wins.
  const imgStyle: React.CSSProperties = fill
    ? {
        position: 'absolute',
        height: '100%',
        width: '100%',
        inset: 0,
        objectFit: 'cover',
        ...style,
      }
    : { ...style };

  const widthInt = toInt(width);
  const heightInt = toInt(height);
  const qualityInt = toInt(quality);

  const srcPath = String(src || '')
    .split('?')[0]
    .toLowerCase();
  const passthroughSrc =
    srcPath.startsWith('data:') ||
    srcPath.startsWith('blob:') ||
    srcPath.endsWith('.svg') ||
    srcPath.endsWith('.gif') ||
    srcPath.endsWith('.ico');

  // Skip /_vista/image when the optimizer is unavailable (static CDN hosts)
  // or the format cannot be resized (SVG/GIF/ICO).
  const disableOptimization =
    !src ||
    !!unoptimized ||
    !!config.unoptimized ||
    passthroughSrc ||
    isStaticImageHost() ||
    isVercelStaticBuild();

  let finalSrc = src;
  // `srcSet` is not destructured above, so the caller's explicit value lives in `rest`.
  // Preserve it: when Vista generates no candidates (unoptimized, passthrough formats,
  // static hosts) the caller's own srcSet must survive instead of becoming `undefined`.
  let srcSet: string | undefined = rest.srcSet;

  if (!disableOptimization) {
    const plan = planSrcSet(widthInt, sizes, fill, config);
    srcSet = plan.widths
      .map((w, index) => {
        const url = loader({ src, width: w, quality: qualityInt });
        return `${url} ${plan.kind === 'x' ? `${index + 1}x` : `${w}w`}`;
      })
      .join(', ');
    // The plain `src` is what crawlers, RSS readers and srcset-less clients fetch:
    // point it at the largest planned variant instead of the raw original.
    finalSrc = loader({ src, width: plan.widths[plan.widths.length - 1], quality: qualityInt });
  }

  return {
    ...rest,
    src: finalSrc,
    alt,
    width: widthInt,
    height: heightInt,
    loading: priority ? 'eager' : loading || 'lazy',
    style: imgStyle,
    sizes: sizes || (fill ? '100vw' : undefined),
    srcSet,
    className,
  };
}

/** Next.js-compatible name for `getImgProps` (art direction, CSS backgrounds). */
export function getImageProps(
  props: ImageProps,
  config?: ImageConfigComplete,
  loader?: ImageLoader
): { props: ImgProps } {
  return { props: getImgProps(props, config, loader) };
}
