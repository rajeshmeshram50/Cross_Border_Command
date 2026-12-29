import api from '../../../../api';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import type { Clarity } from './data';

/** What the file is for: a product attachment, or a New Supplier's business card. */
type UploadKind = 'clarity' | 'card';

/** Limits of POST /p2p/upload (SourcingController::UPLOAD_TYPES). */
export const ATTACHMENT = { types: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'doc', 'docx', 'xls', 'xlsx'], maxMb: 10 };
export const CARD = { types: ['pdf', 'jpg', 'jpeg', 'png', 'webp'], maxMb: 5 };

/* Files already stored, so saving again after a failed save does not upload them twice. */
const stored = new WeakMap<File, Promise<string>>();

/** Stores one file and returns its path (sent with the target or the mapping). */
export function uploadP2pFile(file: File, kind: UploadKind): Promise<string> {
  let path = stored.get(file);
  if (!path) {
    path = send(file, kind);
    stored.set(file, path);
    path.catch(() => stored.delete(file));   // a failed upload is tried again
  }
  return path;
}

async function send(file: File, kind: UploadKind): Promise<string> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('kind', kind);
  // An undefined Content-Type lets the browser set multipart/form-data with its boundary.
  const res = await api.post<{ data: { path: string } }>('/p2p/upload', fd, { headers: { 'Content-Type': undefined as unknown as string } });
  const path = res.data?.data?.path;
  if (!path) throw new Error('The upload returned no path');
  return path;
}

/** An attachment's stored paths (a target saved in Bulk Sourcing can hold several). */
const pathsOf = (c: Clarity) => c.value.split('\n').map(s => s.trim()).filter(Boolean);

/** The attachment's file name ("spec.pdf", "spec.pdf +2"). */
export const attachmentName = (c: Clarity) => {
  if (c.file) return c.file.name;
  const paths = pathsOf(c);
  return `${paths[0]?.split('/').pop() ?? 'Attachment'}${paths.length > 1 ? ` +${paths.length - 1}` : ''}`;
};

/** The file itself: the one just picked, or a stored one through the API, which checks the company. */
const blobOf = async (c: Clarity): Promise<Blob> =>
  c.file ?? (await api.get<Blob>('/p2p/clarity/download', { params: { path: pathsOf(c)[0] }, responseType: 'blob' })).data;
/** Older files outside the clarity folder have a plain public address. */
const publicUrl = (c: Clarity) => {
  const path = pathsOf(c)[0];
  return !c.file && path && !path.includes('/p2p/clarity/') ? resolveFileUrl(path) : '';
};
const freeLater = (url: string) => window.setTimeout(() => URL.revokeObjectURL(url), 60000);

/** Opens an attachment in a new tab. The tab opens first, on the click itself, so the browser does not block it as a pop-up. */
export async function openAttachment(c: Clarity) {
  if (!c.file && !pathsOf(c).length) return;
  const direct = publicUrl(c);
  if (direct) { window.open(direct, '_blank', 'noopener'); return; }
  const tab = window.open('', '_blank');
  try {
    const url = URL.createObjectURL(await blobOf(c));
    if (tab) tab.location.href = url; else window.open(url, '_blank');
    freeLater(url);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

/** Saves an attachment to the user's computer. */
export async function downloadAttachment(c: Clarity) {
  if (!c.file && !pathsOf(c).length) return;
  const url = publicUrl(c) || URL.createObjectURL(await blobOf(c));
  const a = document.createElement('a');
  a.href = url;
  a.download = c.file?.name ?? pathsOf(c)[0].split('/').pop() ?? 'attachment';
  a.click();
  if (url.startsWith('blob:')) freeLater(url);
}
