/**
 * A glowing scan-line sweeping down over a subtle grid, rendered with pure CSS.
 * Meant to sit as a transparent overlay on top of the OCR dialog's captured
 * image while it's being analyzed.
 */
export function OCRScanAnimation({ className }: { className?: string }) {
  return (
    <div
      className={className}
      aria-hidden="true"
      style={{ pointerEvents: 'none', overflow: 'hidden' }}
    >
      <div
        className="absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'linear-gradient(to right, var(--accent) 1px, transparent 1px), linear-gradient(to bottom, var(--accent) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />
      <div
        className="absolute left-0 right-0 -translate-y-1/2 motion-reduce:top-1/2"
        style={{
          animation: 'ocr-scan-sweep 1.4s linear infinite',
        }}
      >
        <div
          className="h-6 w-full opacity-25"
          style={{
            background:
              'linear-gradient(to bottom, transparent, var(--accent), transparent)',
          }}
        />
        <div
          className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[3px] opacity-90"
          style={{ backgroundColor: 'var(--accent)' }}
        />
      </div>
    </div>
  )
}
