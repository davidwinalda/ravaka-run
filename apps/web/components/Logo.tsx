// Ravaka Run brand mark. Horizontal lockup on light surfaces, yellow app icon +
// light wordmark on dark surfaces (per DESIGN_SYSTEM.md).
export function Logo({ className = "h-8 w-auto" }: { className?: string }) {
  return (
    <>
      {/* light surface */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo-horizontal.svg"
        alt="Ravaka Run"
        className={`${className} dark:hidden`}
        width={530}
        height={106}
      />
      {/* dark surface */}
      <span className={`hidden items-center gap-2 dark:inline-flex ${className}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/icon-yellow.svg" alt="" className="h-full w-auto" aria-hidden="true" />
        <span className="font-mono text-[15px] font-semibold tracking-tight text-ink">ravaka run</span>
      </span>
    </>
  );
}

export function Mark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/brand/mark.svg" alt="Ravaka Run" className={className} width={108} height={106} />
  );
}
