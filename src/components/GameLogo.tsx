export const GAME_LOGO_SRC = '/assets/aistudio/1795893710474_978a03df.jpg';

export type GameLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface GameLogoProps {
  size?: GameLogoSize;
  alt?: string;
  decorative?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<GameLogoSize, string> = {
  xs: 'h-7 w-7 rounded-lg',
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-12 w-12 rounded-xl',
  lg: 'h-16 w-16 sm:h-20 sm:w-20 rounded-2xl',
  xl: 'h-20 w-20 sm:h-24 sm:w-24 rounded-2xl',
};

/**
 * Official SUI QUICKFIRE emblem cropped cleanly into a crisp rounded icon badge.
 */
export function GameLogo({
  size = 'sm',
  alt = 'SUI QUICKFIRE logo',
  decorative = false,
  className = '',
}: GameLogoProps) {
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-white border border-[#4DA2FF]/35 shadow-[0_8px_28px_rgba(77,162,255,0.22)] ${SIZE_CLASSES[size]} ${className}`}
    >
      <img
        src={GAME_LOGO_SRC}
        alt={decorative ? '' : alt}
        aria-hidden={decorative ? true : undefined}
        decoding="async"
        className="h-full w-full object-cover object-center scale-[1.18] select-none pointer-events-none"
      />
    </span>
  );
}
