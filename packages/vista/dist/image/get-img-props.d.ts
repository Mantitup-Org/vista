import { ImageConfigComplete } from './image-config';
import { ImageLoader } from './image-loader';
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
    onLoadingComplete?: (result: {
        naturalWidth: number;
        naturalHeight: number;
    }) => void;
};
type ImgProps = React.ImgHTMLAttributes<HTMLImageElement> & {
    width?: number;
    height?: number;
    srcSet?: string;
};
/** True when the build or host has no `/_vista/image` optimizer available. */
export declare function isStaticImageHost(): boolean;
export declare function getImgProps(props: ImageProps, config?: ImageConfigComplete, defaultLoader?: ImageLoader): ImgProps;
/** Next.js-compatible name for `getImgProps` (art direction, CSS backgrounds). */
export declare function getImageProps(props: ImageProps, config?: ImageConfigComplete, loader?: ImageLoader): {
    props: ImgProps;
};
export {};
