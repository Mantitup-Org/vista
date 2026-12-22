'use client';
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getImageProps = exports.getImgProps = exports.Image = void 0;
const jsx_runtime_1 = require("react/jsx-runtime");
const react_1 = require("react");
const get_img_props_1 = require("./get-img-props");
Object.defineProperty(exports, "getImgProps", { enumerable: true, get: function () { return get_img_props_1.getImgProps; } });
Object.defineProperty(exports, "getImageProps", { enumerable: true, get: function () { return get_img_props_1.getImageProps; } });
const image_config_1 = require("./image-config");
const image_loader_1 = require("./image-loader");
// Blur placeholder styles
const blurStyle = {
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
const wrapperStyle = {
    position: 'relative',
    overflow: 'hidden',
};
/**
 * Box-level style properties describe the *outer* element. When the blur wrapper
 * adopts them (responsive `width: '100%'`), the inner <img> must not repeat them,
 * or margins/max-widths are applied twice and an explicit `width` fights the
 * wrapper. Everything else (objectFit, borderRadius, filter, …) stays on the image.
 */
const OUTER_STYLE_PROPERTIES = [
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
function splitOuterStyle(style) {
    const outer = {};
    const inner = {};
    for (const [key, value] of Object.entries(style || {})) {
        if (value !== undefined && OUTER_STYLE_PROPERTIES.includes(key)) {
            outer[key] = value;
        }
        else {
            inner[key] = value;
        }
    }
    return { outer: outer, inner: inner };
}
exports.Image = (0, react_1.forwardRef)((props, ref) => {
    const { placeholder, blurDataURL, fill, onLoadingComplete, onError, priority, ...restProps } = props;
    const [isLoaded, setIsLoaded] = (0, react_1.useState)(false);
    const [useDirectSrc, setUseDirectSrc] = (0, react_1.useState)(false);
    // Combine refs
    const setRefs = (0, react_1.useCallback)((node) => {
        if (node && node.complete && node.naturalWidth > 0) {
            setIsLoaded(true);
        }
        if (typeof ref === 'function') {
            ref(node);
        }
        else if (ref) {
            ref.current = node;
        }
    }, [ref]);
    // Handle image load complete
    const handleLoad = (0, react_1.useCallback)((event) => {
        const img = event.currentTarget;
        setIsLoaded(true);
        if (onLoadingComplete) {
            onLoadingComplete({
                naturalWidth: img.naturalWidth,
                naturalHeight: img.naturalHeight,
            });
        }
    }, [onLoadingComplete]);
    const handleError = (0, react_1.useCallback)((event) => {
        if (!useDirectSrc) {
            // If optimizer endpoint fails (common on static hosts), fall back to raw src.
            setUseDirectSrc(true);
        }
        if (typeof onError === 'function') {
            onError(event);
        }
    }, [onError, useDirectSrc]);
    // Get processed img props
    const imgProps = (0, get_img_props_1.getImgProps)({ ...restProps, fill, priority, unoptimized: useDirectSrc || restProps.unoptimized }, (0, image_config_1.resolveRuntimeImageConfig)(), image_loader_1.defaultLoader);
    const fallbackSrc = String(restProps.src || '');
    const effectiveSrc = useDirectSrc ? fallbackSrc : imgProps.src;
    const effectiveSrcSet = useDirectSrc ? undefined : imgProps.srcSet;
    // Determine if we should show blur placeholder
    const showBlur = placeholder === 'blur' && blurDataURL && !isLoaded;
    const needsWrapper = showBlur;
    // Only move outer box styles to the wrapper when the wrapper is actually rendered
    // (`showBlur`) and sizing is responsive; otherwise leave the <img> style untouched.
    const responsiveSizing = showBlur && !fill && (imgProps.style?.width !== undefined || imgProps.style?.height !== undefined);
    // Box properties the wrapper adopts, so the inner <img> does not repeat them.
    const { outer: outerStyle, inner: innerStyle } = splitOuterStyle(imgProps.style);
    // Wrapper box: responsive values win; unset axis falls back to 'auto' so aspectRatio drives sizing.
    // Fixed-size blur images keep intrinsic pixel fallbacks and leave outer box properties on the <img>.
    const sizingStyle = {
        display: imgProps.style?.display || 'inline-block',
        width: responsiveSizing
            ? (outerStyle.width ?? 'auto')
            : (imgProps.style?.width ?? imgProps.width),
        height: responsiveSizing
            ? (outerStyle.height ?? 'auto')
            : (imgProps.style?.height ?? imgProps.height),
    };
    if (responsiveSizing) {
        if (outerStyle.maxWidth !== undefined)
            sizingStyle.maxWidth = outerStyle.maxWidth;
        if (outerStyle.minWidth !== undefined)
            sizingStyle.minWidth = outerStyle.minWidth;
        if (outerStyle.maxHeight !== undefined)
            sizingStyle.maxHeight = outerStyle.maxHeight;
        if (outerStyle.minHeight !== undefined)
            sizingStyle.minHeight = outerStyle.minHeight;
        if (outerStyle.margin !== undefined)
            sizingStyle.margin = outerStyle.margin;
        if (outerStyle.marginTop !== undefined)
            sizingStyle.marginTop = outerStyle.marginTop;
        if (outerStyle.marginRight !== undefined)
            sizingStyle.marginRight = outerStyle.marginRight;
        if (outerStyle.marginBottom !== undefined)
            sizingStyle.marginBottom = outerStyle.marginBottom;
        if (outerStyle.marginLeft !== undefined)
            sizingStyle.marginLeft = outerStyle.marginLeft;
        if (outerStyle.aspectRatio !== undefined) {
            sizingStyle.aspectRatio = outerStyle.aspectRatio;
        }
        else if (typeof imgProps.width === 'number' &&
            Number.isFinite(imgProps.width) &&
            imgProps.width > 0 &&
            typeof imgProps.height === 'number' &&
            Number.isFinite(imgProps.height) &&
            imgProps.height > 0) {
            // `width: 100%; height: auto` then resolves to the exact intrinsic box before
            // load: zero overflow and zero layout shift, matching the loaded image.
            sizingStyle.aspectRatio = `${imgProps.width} / ${imgProps.height}`;
        }
    }
    // Render image element
    const imageElement = ((0, jsx_runtime_1.jsx)("img", { ...imgProps, ref: setRefs, onLoad: handleLoad, onError: handleError, style: {
            ...(responsiveSizing
                ? {
                    // The wrapper owns the box (and margins) now; the image just fills it.
                    ...innerStyle,
                    width: '100%',
                    height: imgProps.style?.height !== undefined &&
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
        }, src: effectiveSrc, srcSet: effectiveSrcSet, decoding: priority ? 'sync' : 'async', fetchPriority: priority ? 'high' : undefined }));
    // Wrap with blur placeholder if needed
    if (needsWrapper) {
        return ((0, jsx_runtime_1.jsxs)("span", { style: fill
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
                }, children: [(0, jsx_runtime_1.jsx)("span", { style: {
                        ...blurStyle,
                        backgroundImage: `url("${blurDataURL}")`,
                        opacity: isLoaded ? 0 : 1,
                    }, "aria-hidden": "true" }), imageElement] }));
    }
    return imageElement;
});
exports.Image.displayName = 'Image';
exports.default = exports.Image;
