import type { Metadata } from 'vista';
import { Manrope } from 'vista/font/google';
import { HomeExperience } from '@/components/home-experience';
import {
  absoluteUrl,
  siteDescription,
  siteName,
  siteOgImage,
  siteTitle,
} from '@/lib/site';

const manrope = Manrope({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-manrope',
});

export const metadata: Metadata = {
  title: {
    default: siteTitle,
    absolute: siteTitle,
  },
  description: siteDescription,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    url: '/',
    title: siteTitle,
    description: siteDescription,
    siteName,
    images: [{ url: siteOgImage, alt: 'Vista logo' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: siteTitle,
    description: siteDescription,
    images: [absoluteUrl(siteOgImage)],
  },
};

export default function Index() {
  return (
    <main
      className={`${manrope.variable} relative bg-background text-foreground`}
      style={{ fontFamily: 'var(--font-manrope), system-ui, sans-serif' }}
    >
      {/* Kick decode before the client hero mounts — full + narrow plate */}
      <link
        rel="preload"
        as="image"
        href="/greek-bust.webp?v=8"
        type="image/webp"
        imageSrcSet="/greek-bust-sm.webp?v=8 480w, /greek-bust.webp?v=8 864w"
        imageSizes="(max-width: 640px) 480px, min(48vw, 720px)"
        fetchPriority="high"
      />
      <link
        rel="preload"
        as="image"
        href="/greek-bust-skeleton.webp?v=8"
        type="image/webp"
        imageSrcSet="/greek-bust-skeleton-sm.webp?v=8 480w, /greek-bust-skeleton.webp?v=8 864w"
        imageSizes="(max-width: 640px) 480px, min(48vw, 720px)"
      />
      <HomeExperience />
    </main>
  );
}
