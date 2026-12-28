import api from '../../api';
import { saveApiBlob } from '../../utils/downloadFile';

export type VaultSignFile = 'signed' | 'certificate';

export const signFileStem = (name?: string | null) => (name || 'document').replace(/[^a-z0-9\-_.]/gi, '_');

export const remindSignature = (id: number) =>
  api.post(`/clm/signature-requests/${id}/remind`).then(r => Number(r.data?.data?.reminder_count ?? 0));

export const saveSignatureFile = async (id: number, kind: VaultSignFile, stem: string) => {
  const path = kind === 'signed' ? `/clm/signature-requests/${id}/download-file/0` : `/clm/signature-requests/${id}/certificate`;
  const r = await api.get(path, { responseType: 'blob' }).catch(async (e: { response?: { data?: unknown } }) => {
    const body = e?.response?.data;
    const text = body instanceof Blob ? await body.text().catch(() => '') : '';
    let message = '';
    try { message = String(JSON.parse(text)?.message ?? ''); } catch { message = ''; }
    throw message ? new Error(message) : e;
  });
  await saveApiBlob(r.data, `${stem}_${kind}.pdf`, 'pdf');
};
