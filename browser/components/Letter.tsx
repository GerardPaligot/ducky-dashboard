// Stands for the logo of a service that has none here.
export const Letter = ({ of }: { of: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <text x="12" y="18" fontSize="18" fontWeight="600" textAnchor="middle">
      {of[0]}
    </text>
  </svg>
);
