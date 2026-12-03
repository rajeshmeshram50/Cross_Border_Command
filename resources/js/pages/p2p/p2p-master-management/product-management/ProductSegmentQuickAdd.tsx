// "+" next to Segment in Add / Edit Product: the CLM Segment master's own Add form.
// Kept in its own file so the CLM Segment page and CLM's large shared styles (clmShared.ts) are
// downloaded only when this quick-add is opened, not every time the product popup opens.
import { SegmentModal, type SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
import { CLM_CSS } from '../../../clm/shared/clmShared';

export type { SegmentForm };

export default function ProductSegmentQuickAdd(props: Parameters<typeof SegmentModal>[0]) {
  return (
    <>
      <style>{CLM_CSS}</style>
      <SegmentModal {...props} />
    </>
  );
}
