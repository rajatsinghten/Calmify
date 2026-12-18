export function DuskBackdrop({ fullScreen = false }: { fullScreen?: boolean }) {
  return (
    <div className={`${fullScreen ? 'fixed' : 'absolute'} inset-0 pointer-events-none select-none overflow-hidden`} aria-hidden="true">
      <img
        src="/dusk-bg.jpg"
        alt=""
        className={`h-full w-full object-cover object-center ${fullScreen ? 'opacity-70' : 'opacity-40'}`}
      />
      <div className="absolute inset-0 bg-gradient-to-b from-[var(--color-paper)]/30 via-[var(--color-paper)]/75 to-[var(--color-paper)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_75%_60%_at_50%_35%,transparent_20%,var(--color-paper)_90%)]" />
    </div>
  );
}
