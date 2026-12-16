/** Supplier code as shown everywhere: the trailing number, 3 digits, "S-" prefix (VEN0007 → S-007). */
export const formatSupplierCode = (raw: string): string => {
  const m = String(raw ?? '').match(/(\d+)\s*$/);
  return m ? `S-${m[1].padStart(3, '0')}` : String(raw ?? '');
};
