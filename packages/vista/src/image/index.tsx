'use client';

import React, { forwardRef, useState, useCallback, useRef } from 'react';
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

export type EnhancedImageProps = ImageProps;

export const Image = forwardRef<HTMLImageElement, EnhancedImageProps>((props, ref) => {
    const {
        placeholder,
        blurDataURL,
        fill,
        onLoad,
        onLoadingComplete,
        onError,
        priority,
        ...restProps
    } = props;

    const [isLoaded, setIsLoaded] = useState(false);
    const [useDirectSrc, setUseDirectSrc] = useState(false);
    const notifiedRef = useRef<{ img: HTMLImageElement; src: string } | null>(null);
    const currentSrcKey = String(restProps.src || '');

    const notifyLoadComplete = useCallback((
        img: HTMLImageElement,
        event?: React.SyntheticEvent<HTMLImageElement>
    ) => {
        if (
            notifiedRef.current &&
            notifiedRef.current.img === img &&
            notifiedRef.current.src === currentSrcKey
        ) {
            return;
        }
        notifiedRef.current = { img, src: currentSrcKey };
        setIsLoaded(true);

        // The caller's onLoad is destructured out of `props` (so it is not forwarded
        // through `restProps`/`imgProps` and then overwritten here) and called here.
        if (typeof onLoad === 'function') {
            const loadEvent =
                event ??
                ({ type: 'load', target: img, currentTarget: img } as unknown as React.SyntheticEvent<HTMLImageElement>);
            onLoad(loadEvent);
        }

        if (onLoadingComplete) {
            onLoadingComplete({
                naturalWidth: img.naturalWidth,
                naturalHeight: img.naturalHeight,
            });
        }
    }, [currentSrcKey, onLoad, onLoadingComplete]);

    // Combine refs
    const setRefs = useCallback((node: HTMLImageElement | null) => {
        if (node && node.complete && node.naturalWidth > 0) {
            notifyLoadComplete(node);
        }
        if (typeof ref === 'function') {
            ref(node);
        } else if (ref) {
            (ref as React.MutableRefObject<HTMLImageElement | null>).current = node;
        }
    }, [notifyLoadComplete, ref]);

    // Handle image load complete
    const handleLoad = useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
        notifyLoadComplete(event.currentTarget, event);
    }, [notifyLoadComplete]);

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

    // Keep the wrapper and blur overlay mounted for the lifetime of a blur image
    // so flipping `isLoaded` fades the image in without remounting the <img> node.
    const hasBlurPlaceholder = placeholder === 'blur' && Boolean(blurDataURL);
    const needsWrapper = hasBlurPlaceholder;

    // Render image element
    const imageElement = (
        <img
            {...imgProps}
            ref={setRefs}
            onLoad={handleLoad}
            onError={handleError}
            style={{
                ...imgProps.style,
                ...(hasBlurPlaceholder ? {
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
                              display: imgProps.style?.display || 'inline-block',
                              width: imgProps.width,
                              height: imgProps.height,
                          }
                }
            >
                {/* Blur placeholder */}
                <span
                    style={{
                        ...blurStyle,
                        backgroundImage: isLoaded ? 'none' : `url("${blurDataURL}")`,
                        filter: isLoaded ? 'none' : blurStyle.filter,
                        opacity: isLoaded ? 0 : 1,
                        pointerEvents: 'none',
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
