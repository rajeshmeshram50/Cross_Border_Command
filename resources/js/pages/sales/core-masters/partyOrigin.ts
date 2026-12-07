/* Domestic / International rule for a party (customer, consignee, supplier), on its own so a list page
   can use it without loading the PartyFilterModal popup. */

/** One row, narrowed to just what the party filters look at. */
export type FilterableParty = {
  country?: string | null;
  segment?: string | null;
  whatsapp?: string | null;
  same_as_customer?: boolean;
  /** Supplier Type name (supplier list only) — Material / Goods, Services,
   *  FFD / Transporter. Absent on customer / consignee rows. */
  type?: string | null;
};

/** India == domestic — the same rule the forms and the backend's Gst use. */
export const isDomesticParty = (c: FilterableParty): boolean =>
  (c.country ?? '').trim() === 'India';
