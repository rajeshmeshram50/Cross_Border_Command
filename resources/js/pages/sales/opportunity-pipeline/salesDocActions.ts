import api from '../../../api';

export type SalesDocKind = 'quotation' | 'pi';

export const SALES_DOC_BASE: Record<SalesDocKind, string> = {
  quotation: '/sales/quotations',
  pi: '/sales/proforma-invoices',
};

export const salesDocUrl = (kind: SalesDocKind, id: unknown, action: 'preview-pdf' | 'email' | 'sync') =>
  `${SALES_DOC_BASE[kind]}/${id}/${action}`;

export const asPdf = (data: unknown) => new Blob([data as BlobPart], { type: 'application/pdf' });

export const fetchSalesPdf = (kind: SalesDocKind, id: unknown, signature: boolean) =>
  api.post(salesDocUrl(kind, id, 'preview-pdf'), { signature }, { responseType: 'blob' }).then(r => asPdf(r.data));

export const fetchSignedPdf = (sigId: number, mode: 'view' | 'download') =>
  api.get(`/clm/signature-requests/${sigId}/${mode}-file/0`, { responseType: 'blob' }).then(r => asPdf(r.data));

export const openPdf = (blob: Blob, win: Window | null = null) => {
  const url = URL.createObjectURL(blob);
  if (win) win.location.href = url;
  else window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
