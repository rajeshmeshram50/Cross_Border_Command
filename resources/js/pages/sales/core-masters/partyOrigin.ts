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

/* Clicking a contact's email starts a new message to it, the same as the Supplier list:
   - phone / tablet: mailto: opens the device's mail app (the Gmail app);
   - desktop: Gmail's compose page in a new tab. Most desktops have no mail app set for mailto:
     links (Windows then only says "You'll need a new app"), so mailto: is not used there. */
const IS_TOUCH_DEVICE = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
/** Props for the <a> round a contact email: spread them, e.g. <a {...mailComposeLink(email)}>. */
export function mailComposeLink(email: string) {
  return IS_TOUCH_DEVICE
    ? { href: `mailto:${email}` }
    : { href: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}`, target: '_blank', rel: 'noopener noreferrer' };
}
