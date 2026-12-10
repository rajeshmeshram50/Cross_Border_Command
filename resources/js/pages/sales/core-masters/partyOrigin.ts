/* Domestic / International rule for a party (customer, consignee, supplier). Matches the backend's
   Gst::isDomestic: the trimmed country is exactly 'India'. */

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

/** India == domestic: the backend's rule (App\Support\Gst::isDomestic - trimmed, exact 'India'). Every
    Customer / Consignee screen uses this one check, so a party never counts as domestic in one place and
    international in another. */
export const isDomesticCountry = (country?: string | null): boolean => (country ?? '').trim() === 'India';

export const isDomesticParty = (c: FilterableParty): boolean => isDomesticCountry(c.country);
