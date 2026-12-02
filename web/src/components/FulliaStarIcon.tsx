import type { SVGProps } from 'react';

/**
 * Estrela de 4 pontas extraída do "F" da logo FullIA Energy.
 */
export function FulliaStarIcon({
  className = 'h-5 w-5',
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M12 1.5C13.05 7.4 16.6 10.95 22.5 12C16.6 13.05 13.05 16.6 12 22.5C10.95 16.6 7.4 13.05 1.5 12C7.4 10.95 10.95 7.4 12 1.5Z" />
    </svg>
  );
}
