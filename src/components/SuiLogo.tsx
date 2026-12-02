import { useId } from 'react';

interface SuiLogoProps {
  size?: number;
  color?: string;
  className?: string;
}

/**
 * Official Sui water-drop brand mark rendered as a crisp, proportional vector.
 */
export function SuiLogo({
  size = 24,
  color = '#4DA2FF',
  className = '',
}: SuiLogoProps) {
  const maskId = useId();
  const height = Math.round((size * 128) / 100);

  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 100 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="xMidYMid meet"
      aria-label="Sui logo"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <mask id={maskId}>
          <rect width="100" height="128" fill="white" />
          {/* Clean S-wave ribbon cutout */}
          <path
            d="M71 42C61 56 46 60 36 70C27 79 27 93 34 103C36 106 41 104 39 99C35 90 36 81 44 74C53 65 69 60 79 46C81 42 74 38 71 42Z"
            fill="black"
          />
        </mask>
      </defs>
      <path
        d="M50 3C50 3 93 52.4 93 82.5C93 106.524 73.748 126 50 126C26.252 126 7 106.524 7 82.5C7 52.4 50 3 50 3Z"
        fill={color}
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}
