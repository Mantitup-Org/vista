/**
 * Shown instead of the site on phones (below Tailwind's `md`, 768px) until the
 * mobile layout is ready. Pure CSS, so it appears before any JavaScript loads.
 */
export function MobileBlock() {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-block-title"
      className="fixed inset-0 z-[1000] flex flex-col items-center justify-center bg-[#0a0a0a] px-8 text-center text-[#ededed] md:hidden"
    >
      <img src="/vista.svg" alt="Vista.js" width={180} height={46} className="mb-10 h-auto w-[180px] invert" />
      <h1 id="mobile-block-title" className="text-2xl font-semibold tracking-tight">
        Mobile view isn&apos;t ready yet
      </h1>
      <p className="mt-4 max-w-xs text-base leading-relaxed text-[#ededed]/65">
        Please open this site on a laptop or desktop. A mobile layout is on the way.
      </p>
      <p className="mt-10 font-mono text-sm text-[#ff4c30]">vistajs.pages.dev</p>
    </div>
  );
}
