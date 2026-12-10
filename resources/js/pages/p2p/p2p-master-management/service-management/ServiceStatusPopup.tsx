/* Activate / Deactivate a service: the kit popup (teal header, one card, 40px footer buttons) in place
   of the app-wide confirm dialog, so it matches the rest of Service Management. */
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupInfo, MasterPopupInfoItem,
} from '../../../../components/master-kit';
import { SVC_ICONS } from './serviceIcons';

const ICON_POWER = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18.36 6.64a9 9 0 1 1-12.73 0" /><line x1="12" y1="2" x2="12" y2="12" />
  </svg>
);

export function ServiceStatusPopup({ code, name, activate, busy, onConfirm, onClose }: {
  code: string;
  name: string;
  /** true = the service is inactive and is being activated. */
  activate: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const verb = activate ? 'Activate' : 'Deactivate';
  return (
    <MasterPopup size="narrow" width={560} icon={ICON_POWER} title={`${verb} Service · ${code}`} sub={name}
      busy={busy} onClose={onClose}
      footer={<>
        <MasterPopupButton onClick={onClose} disabled={busy}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={onConfirm} disabled={busy} aria-busy={busy || undefined}>
          {busy ? `${activate ? 'Activating' : 'Deactivating'}…` : `${verb} Service`}
        </MasterPopupButton>
      </>}>
      <MasterPopupCard icon={SVC_ICONS.info} title="What happens next">
        {activate ? (
          <MasterPopupInfo title="Once active" note="You can deactivate it again any time.">
            <MasterPopupInfoItem tone="ok" label="Editable">The service can be edited again.</MasterPopupInfoItem>
            <MasterPopupInfoItem tone="ok" label="Mappable">It can be mapped to suppliers again.</MasterPopupInfoItem>
          </MasterPopupInfo>
        ) : (
          <MasterPopupInfo title="Once inactive" note="You can activate it again any time.">
            <MasterPopupInfoItem tone="ok" label="Kept">It stays in the list with all its details.</MasterPopupInfoItem>
            <MasterPopupInfoItem tone="no" label="Locked">It can’t be edited or mapped to suppliers until it’s activated again.</MasterPopupInfoItem>
          </MasterPopupInfo>
        )}
      </MasterPopupCard>
    </MasterPopup>
  );
}
