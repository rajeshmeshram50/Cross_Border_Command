/** Cold-chain temperature presets (Figma). Shared by the Add/Edit form (preset chips) and the
 *  product list (Cold Chain badge), kept here so the list doesn't pull in the whole form. */
export const COLD_CHAIN_PRESETS = [
  { label: 'Chilled',     min: 2,   max: 8 },
  { label: 'Cool',        min: 8,   max: 15 },
  { label: 'Frozen',      min: -25, max: -18 },
  { label: 'Deep Frozen', min: -40, max: -25 },
] as const;

/** The preset whose range matches min / max exactly, if any. */
export function coldChainPreset(min: number | null | undefined, max: number | null | undefined) {
  if (min == null || max == null) return undefined;
  return COLD_CHAIN_PRESETS.find(p => p.min === Number(min) && p.max === Number(max));
}
