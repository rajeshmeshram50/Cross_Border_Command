import { Suspense, lazy, useEffect, useState } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { clmApiProblem } from '../shared/clmShared';

/* View Contract in Agreements We Sent / To Approve: the saved contract in the shared Document Preview
   (the PDF render the CTC form shows), with its saved header, footer and page setup. */
const ClmDocPreviewModal = lazy(() => import('../shared/doc-editor/ClmDocPreviewModal'));

type Saved = { content: string; header?: Record<string, unknown>; footer?: Record<string, unknown>; margins?: { left: number; right: number } };

export default function CtcDocPreview({ dbId, sub, onClose }: { dbId: number; sub: string; onClose: () => void }) {
  const toast = useToast();
  const [doc, setDoc] = useState<Saved | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<{ data?: Record<string, unknown> }>(`/clm/ctc-contracts/${dbId}`)
      .then(({ data }) => {
        if (!alive) return;
        const r = data?.data ?? {};
        const obj = (v: unknown) => (v && typeof v === 'object' ? v as Record<string, unknown> : undefined);
        const pc = obj(r.page_config) as { margin_left?: number; margin_right?: number; margin_x?: number } | undefined;
        setDoc({
          content: String(r.content ?? ''),
          header: obj(r.header_config),
          footer: obj(r.footer_config),
          margins: pc ? { left: Number(pc.margin_left ?? pc.margin_x ?? 0), right: Number(pc.margin_right ?? pc.margin_x ?? 0) } : undefined,
        });
      })
      .catch(e => { if (alive) { toast.error('Could not open the contract', clmApiProblem(e, 'Please try again.')); onClose(); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbId]);

  if (!doc) return null;
  return (
    <Suspense fallback={null}>
      <ClmDocPreviewModal ctc endpoint="/clm/ctc-contracts/preview-live" docId={dbId} content={doc.content}
        headerConfig={doc.header} footerConfig={doc.footer} margins={doc.margins} sub={sub} title="View Draft" onClose={onClose} />
    </Suspense>
  );
}
