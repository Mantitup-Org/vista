'use client';

import React, { forwardRef, useState, useCallback } from 'react';
import { getImgProps, getImageProps, ImageProps } from './get-img-props';
import { resolveRuntimeImageConfig } from './image-config';
import { defaultLoader } from './image-loader';

// Blur placeholder styles
const blurStyle: React.CSSProperties = {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    filter: 'blur(20px)',
    transform: 'scale(1.1)',
    transition: 'opacity 0.3s ease-in-out',
};

const wrapperStyle: React.CSSProperties = {
    position: 'relative',
    overflow: 'hidden',
};

/**
 * Box-level style properties describe the *outer* element. When the blur wrapper
 * adopts them (responsive `width: '100%'`), the inner <img> must not repeat them,
 * or margins/max-widths are applied twice and an explicit `width` fights the
 * wrapper. Everything else (objectFit, borderRadius, filter, …) stays on the image.
 */
const OUTER_STYLE_PROPERTIES: readonly string[] = [
    'display',
    'width',
    'height',
    'maxWidth',
    'minWidth',
    'maxHeight',
    'minHeight',
    'aspectRatio',
    'margin',
    'marginTop',
    'marginRight',
    'marginBottom',
    'marginLeft',
];

function splitOuterStyle(style: React.CSSProperties | undefined): {
    outer: React.CSSProperties;
    inner: React.CSSProperties;
} {
    const outer: Record<string, unknown> = {};
    const inner: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(style || {})) {
        if (value !== undefined && OUTER_STYLE_PROPERTIES.includes(key)) {
            outer[key] = value;
        } else {
            inner[key] = value;
        }
    }
    return { outer: outer as React.CSSProperties, inner: inner as React.CSSProperties };
}

export type EnhancedImageProps = ImageProps;

export const Image = forwardRef<HTMLImageElement, EnhancedImageProps>((props, ref) => {
    const {
        placeholder,
        blurDataURL,
        fill,
        onLoadingComplete,
        onError,
        priority,
        ...restProps
    } = props;

    const [isLoaded, setIsLoaded] = useState(false);
    const [useDirectSrc, setUseDirectSrc] = useState(false);

    // Combine refs
    const setRefs = useCallback((node: HTMLImageElement | null) => {
        if (node && node.complete && node.naturalWidth > 0) {
            setIsLoaded(true);
        }
        if (typeof ref === 'function') {
            ref(node);
        } else if (ref) {
            (ref as React.MutableRefObject<HTMLImageElement | null>).current = node;
        }
    }, [ref]);

    // Handle image load complete
    const handleLoad = useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
        const img = event.currentTarget;
        setIsLoaded(true);

        if (onLoadingComplete) {
            onLoadingComplete({
                naturalWidth: img.naturalWidth,
                naturalHeight: img.naturalHeight,
            });
        }
    }, [onLoadingComplete]);

    const handleError = useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
        if (!useDirectSrc) {
            // If optimizer endpoint fails (common on static hosts), fall back to raw src.
            setUseDirectSrc(true);
        }
        if (typeof onError === 'function') {
            onError(event);
        }
    }, [onError, useDirectSrc]);

    // Get processed img props
    const imgProps = getImgProps(
        { ...restProps, fill, priority, unoptimized: useDirectSrc || restProps.unoptimized },
        resolveRuntimeImageConfig(),
        defaultLoader
    );

    const fallbackSrc = String(restProps.src || '');
    const effectiveSrc = useDirectSrc ? fallbackSrc : imgProps.src;
    const effectiveSrcSet = useDirectSrc ? undefined : imgProps.srcSet;

    // Determine if we should show blur placeholder
    const showBlur = placeholder === 'blur' && blurDataURL && !isLoaded;
    const needsWrapper = showBlur;

    // Only move outer box styles to the wrapper when the wrapper is actually rendered
    // (`showBlur`) and sizing is responsive; otherwise leave the <img> style untouched.
    const responsiveSizing =
        showBlur && !fill && (imgProps.style?.width !== undefined || imgProps.style?.height !== undefined);

    // Box properties the wrapper adopts, so the inner <img> does not repeat them.
    const { outer: outerStyle, inner: innerStyle } = splitOuterStyle(imgProps.style);

    // Wrapper box: responsive values win; unset axis falls back to 'auto' so aspectRatio drives sizing.
    // Fixed-size blur images keep intrinsic pixel fallbacks and leave outer box properties on the <img>.
    const sizingStyle: React.CSSProperties = {
        display: imgProps.style?.display || 'inline-block',
        width: responsiveSizing
            ? (outerStyle.width ?? 'auto')
            : (imgProps.style?.width ?? imgProps.width),
        height: responsiveSizing
            ? (outerStyle.height ?? 'auto')
            : (imgProps.style?.height ?? imgProps.height),
    };
    if (responsiveSizing) {
        if (outerStyle.maxWidth !== undefined) sizingStyle.maxWidth = outerStyle.maxWidth;
        if (outerStyle.minWidth !== undefined) sizingStyle.minWidth = outerStyle.minWidth;
        if (outerStyle.maxHeight !== undefined) sizingStyle.maxHeight = outerStyle.maxHeight;
        if (outerStyle.minHeight !== undefined) sizingStyle.minHeight = outerStyle.minHeight;
        if (outerStyle.margin !== undefined) sizingStyle.margin = outerStyle.margin;
        if (outerStyle.marginTop !== undefined) sizingStyle.marginTop = outerStyle.marginTop;
        if (outerStyle.marginRight !== undefined) sizingStyle.marginRight = outerStyle.marginRight;
        if (outerStyle.marginBottom !== undefined) sizingStyle.marginBottom = outerStyle.marginBottom;
        if (outerStyle.marginLeft !== undefined) sizingStyle.marginLeft = outerStyle.marginLeft;
        if (outerStyle.aspectRatio !== undefined) {
            sizingStyle.aspectRatio = outerStyle.aspectRatio;
        } else if (
            typeof imgProps.width === 'number' &&
            Number.isFinite(imgProps.width) &&
            imgProps.width > 0 &&
            typeof imgProps.height === 'number' &&
            Number.isFinite(imgProps.height) &&
            imgProps.height > 0
        ) {
            // `width: 100%; height: auto` then resolves to the exact intrinsic box before
            // load: zero overflow and zero layout shift, matching the loaded image.
            sizingStyle.aspectRatio = `${imgProps.width} / ${imgProps.height}`;
        }
    }

    // Render image element
    const imageElement = (
        <img
            {...imgProps}
            ref={setRefs}
            onLoad={handleLoad}
            onError={handleError}
            style={{
                ...(responsiveSizing
                    ? {
                          // The wrapper owns the box (and margins) now; the image just fills it.
                          ...innerStyle,
                          width: '100%',
                          height:
                              imgProps.style?.height !== undefined &&
                              imgProps.style.height !== 'auto'
                                  ? '100%'
                                  : 'auto',
                          maxWidth: '100%',
                          display: 'block',
                      }
                    : imgProps.style),
                ...(showBlur ? {
                    opacity: isLoaded ? 1 : 0,
                    transition: 'opacity 0.5s ease-in-out'
                } : {}),
            }}
            src={effectiveSrc}
            srcSet={effectiveSrcSet}
            decoding={priority ? 'sync' : 'async'}
            fetchPriority={priority ? 'high' : undefined}
        />
    );

    // Wrap with blur placeholder if needed
    if (needsWrapper) {
        return (
            <span
                style={
                    fill
                        ? {
                              // A fill image is absolutely positioned against the caller's
                              // container; the wrapper must cover that box, not collapse to 0x0.
                              ...wrapperStyle,
                              position: 'absolute',
                              inset: 0,
                              display: 'block',
                          }
                        : {
                              ...wrapperStyle,
                              ...sizingStyle,
                          }
                }
            >
                {/* Blur placeholder */}
                <span
                    style={{
                        ...blurStyle,
                        backgroundImage: `url("${blurDataURL}")`,
                        opacity: isLoaded ? 0 : 1,
                    }}
                    aria-hidden="true"
                />
                {imageElement}
            </span>
        );
    }

    return imageElement;
});

Image.displayName = 'Image';

export { getImgProps, getImageProps };
export type { ImageProps };

export default Image;
