import { GameLogo } from './GameLogo';

interface BrandMarkProps {
  size?: 'sm' | 'lg';
}

export function BrandMark({ size = 'sm' }: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <GameLogo size={size === 'lg' ? 'md' : 'sm'} decorative />
      <span className="flex items-baseline gap-1.5">
        <span
          className={`font-display font-extrabold tracking-tight text-slate-50 ${
            size === 'lg' ? 'text-2xl sm:text-3xl' : 'text-base sm:text-lg'
          }`}
        >
          SUI
        </span>
        <span
          className={`font-display font-extrabold tracking-tight bg-gradient-to-r from-[#4DA2FF] to-[#38BDF8] bg-clip-text text-transparent ${
            size === 'lg' ? 'text-2xl sm:text-3xl' : 'text-base sm:text-lg'
          }`}
        >
          QUICKFIRE
        </span>
      </span>
    </span>
  );
}
