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
exports.Image = (0, react_1.forwardRef)((props, ref) => {
    const { placeholder, blurDataURL, fill, onLoad, onLoadingComplete, onError, priority, ...restProps } = props;
    const [isLoaded, setIsLoaded] = (0, react_1.useState)(false);
    const [useDirectSrc, setUseDirectSrc] = (0, react_1.useState)(false);
    const notifiedRef = (0, react_1.useRef)(null);
    const currentSrcKey = String(restProps.src || '');
    const notifyLoadComplete = (0, react_1.useCallback)((img, event) => {
        if (notifiedRef.current &&
            notifiedRef.current.img === img &&
            notifiedRef.current.src === currentSrcKey) {
            return;
        }
        notifiedRef.current = { img, src: currentSrcKey };
        setIsLoaded(true);
        // The caller's onLoad is destructured out of `props` (so it is not forwarded
        // through `restProps`/`imgProps` and then overwritten here) and called here.
        if (typeof onLoad === 'function') {
            const loadEvent = event ??
                { type: 'load', target: img, currentTarget: img };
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
    const setRefs = (0, react_1.useCallback)((node) => {
        if (node && node.complete && node.naturalWidth > 0) {
            notifyLoadComplete(node);
        }
        if (typeof ref === 'function') {
            ref(node);
        }
        else if (ref) {
            ref.current = node;
        }
    }, [notifyLoadComplete, ref]);
    // Handle image load complete
    const handleLoad = (0, react_1.useCallback)((event) => {
        notifyLoadComplete(event.currentTarget, event);
    }, [notifyLoadComplete]);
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
    // Keep the wrapper and blur overlay mounted for the lifetime of a blur image
    // so flipping `isLoaded` fades the image in without remounting the <img> node.
    const hasBlurPlaceholder = placeholder === 'blur' && Boolean(blurDataURL);
    const needsWrapper = hasBlurPlaceholder;
    // Render image element
    const imageElement = ((0, jsx_runtime_1.jsx)("img", { ...imgProps, ref: setRefs, onLoad: handleLoad, onError: handleError, style: {
            ...imgProps.style,
            ...(hasBlurPlaceholder ? {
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
                    display: imgProps.style?.display || 'inline-block',
                    width: imgProps.width,
                    height: imgProps.height,
                }, children: [(0, jsx_runtime_1.jsx)("span", { style: {
                        ...blurStyle,
                        backgroundImage: isLoaded ? 'none' : `url("${blurDataURL}")`,
                        filter: isLoaded ? 'none' : blurStyle.filter,
                        opacity: isLoaded ? 0 : 1,
                        pointerEvents: 'none',
                    }, "aria-hidden": "true" }), imageElement] }));
    }
    return imageElement;
});
exports.Image.displayName = 'Image';
exports.default = exports.Image;
