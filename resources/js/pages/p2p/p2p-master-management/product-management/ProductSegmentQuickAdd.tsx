import { useEffect, useState } from 'react';
import { SegmentModal, nextSegmentCode, type SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
import { loadSegmentRows } from '../masterDataApi';

export type { SegmentForm };

export default function ProductSegmentQuickAdd(props: Omit<Parameters<typeof SegmentModal>[0], 'nextCode'>) {
  const [nextCode, setNextCode] = useState('');
  useEffect(() => {
    let alive = true;
    loadSegmentRows()
      .then(rows => { if (alive) setNextCode(nextSegmentCode(rows.map(r => ({ code: r.code ?? '' })))); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return <SegmentModal {...props} nextCode={nextCode} />;
}
