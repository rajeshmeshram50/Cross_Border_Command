// Segment "+" quick-add (CLM Segment form). Separate file so CLM's large styles load only when opened.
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
