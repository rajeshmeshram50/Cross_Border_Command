import { useCallback, useState } from 'react';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterChoices, MasterChoice, MasterField, MasterFormGrid, MasterIcon,
} from '../../../components/master-kit';
import { sv, P } from '../core-masters/PartyListKit';
import { EMPTY_BASIC, type BasicFormState } from './qpiFormModel';
import { useQpiMasters, type LeadRow } from './qpiMasters';
import { formWithOpportunity } from './QpiBasicForm';
import { QPI_ICO } from './qpiConfig';
import { QpiOpportunityPicker } from './QpiOpportunityPicker';
import type { SalesDocKind } from './salesDocActions';

type StartMode = 'linked' | 'direct';

const TARGET = <><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" /></>;
const ARROW = <><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>;
const DOC_NAME: Record<SalesDocKind, { noun: string; lower: string }> = {
  quotation: { noun: 'Quotation', lower: 'quotation' },
  pi: { noun: 'PI', lower: 'PI' },
};

export function QpiCreateStart({ kind, onClose, onContinue }: {
  kind: SalesDocKind;
  onClose: () => void;
  onContinue: (seed: BasicFormState) => void;
}) {
  const [mode, setMode] = useState<StartMode>('linked');
  const [oppsLoaded, setOppsLoaded] = useState(false);
  const masters = useQpiMasters(oppsLoaded || mode === 'direct');
  const [opp, setOpp] = useState<{ value: string; row: LeadRow } | null>(null);
  const [missing, setMissing] = useState(false);

  const linked = mode === 'linked';
  const { noun, lower } = DOC_NAME[kind];
  const markOppsLoaded = useCallback(() => setOppsLoaded(true), []);
  const waiting = linked && masters.loading;

  const go = () => {
    if (!linked) { onContinue({ ...EMPTY_BASIC, docType: 'Domestic' }); return; }
    if (!opp) { setMissing(true); return; }
    onContinue(formWithOpportunity({ ...EMPTY_BASIC }, opp.value, opp.row, masters));
  };

  return (
    <MasterPopup
      size="narrow"
      width={820}
      formHeader
      icon={sv(QPI_ICO[kind], 22, 2.2)}
      title={`Create ${noun}`}
      sub={`Create with an opportunity ID or as a direct ${lower}`}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>{`The ${lower} form opens next`}</MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={waiting} onClick={go}>Continue{sv(ARROW, 14, 2.4)}</MasterPopupButton>
        </>
      )}
    >
      <div className="mk-pop-form">
        <MasterPopupCard icon={sv(QPI_ICO[kind], 13, 2.2)} title={`How do you want to create the ${lower}?`} sub="Raise it against a sales opportunity, or directly for a customer">
          <MasterFormGrid cols={1}>
            <MasterChoices>
              <MasterChoice icon={sv(TARGET, 20, 2.2)} tag="Linked" title="With Opportunity ID" desc="Quote against an existing opportunity."
                selected={linked} onSelect={() => setMode('linked')} />
              <MasterChoice icon={sv(P.bolt, 20, 2.2)} tag="Direct" title="Without Opportunity ID" desc="Direct quote for any customer."
                selected={!linked} onSelect={() => { setMode('direct'); setMissing(false); }} />
            </MasterChoices>
            {linked && (
              <MasterField label="Opportunity ID" required error={missing ? 'Select an opportunity ID' : undefined}>
                <QpiOpportunityPicker
                  value={opp?.value ?? ''}
                  masters={masters}
                  onPick={(pick) => { setOpp(pick); if (pick) setMissing(false); }}
                  onLoaded={markOppsLoaded}
                />
              </MasterField>
            )}
          </MasterFormGrid>
        </MasterPopupCard>
      </div>
    </MasterPopup>
  );
}
