import type { ReactNode } from 'react';

/* Icons of AttachPicker, the "Add attachment" menu shared by the Product, Supplier and Customer forms. */

export function Svg({ size, sw = 2.2, stroke = 'currentColor', children }: {
  size: number; sw?: number; stroke?: string; children: ReactNode;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={sw}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export const IcoUpload = (p: { size: number; sw?: number; stroke?: string }) => <Svg {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></Svg>;
