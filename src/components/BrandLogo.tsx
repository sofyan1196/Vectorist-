import React from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: { box: 'w-7 h-7', text: 'text-[15px] sm:text-[17px]' },
  md: { box: 'w-8 h-8', text: 'text-lg' },
  lg: { box: 'w-10 h-10', text: 'text-xl' },
} as const;

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'sm',
  showWordmark = true,
  className = '',
}) => {
  const { box, text } = SIZE_MAP[size];

  return (
    <span className={`inline-flex items-center gap-2.5 min-w-0 ${className}`}>
      <svg
        viewBox="0 0 64 64"
        className={`${box} shrink-0 block`}
        aria-hidden="true"
      >
        <rect x="2" y="2" width="60" height="60" rx="18" fill="#f47d31" />
        <path
          d="M19 45 L19 22 C19 19 23 18 25 20.5 L39 43.5 C41 46 45 45 45 42 L45 19"
          fill="none"
          stroke="#ffffff"
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx="45"
          cy="19"
          r="5.5"
          fill="#ffce00"
          stroke="#2d2c2b"
          strokeWidth="2"
        />
      </svg>
      {showWordmark && (
        <span
          className={`${text} font-bold tracking-[-0.025em] text-ink truncate`}
        >
          Naysoft <span className="text-brand-orange">Studio</span>
        </span>
      )}
    </span>
  );
};
