type Cfg = Record<string, unknown>;

const MASTER_LOGO = /(^|\/storage\/)(branches|clients)\//;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

const ownLogo = (part: Cfg): Cfg => {
  if (MASTER_LOGO.test(str(part.logo_path)) || MASTER_LOGO.test(str(part.logo_url))) {
    return { ...part, logo_path: null, logo_url: null, show_logo: false };
  }
  if (!str(part.logo_url) && part.show_logo !== false) return { ...part, show_logo: false };
  return part;
};

export function clmUploadedLogo<T extends object>(cfg: T): T {
  const c = cfg as Cfg;
  const main = ownLogo(c);
  const first = c.first_page && typeof c.first_page === 'object' ? ownLogo(c.first_page as Cfg) : c.first_page;
  return (main === c && first === c.first_page ? cfg : { ...main, first_page: first }) as T;
}
