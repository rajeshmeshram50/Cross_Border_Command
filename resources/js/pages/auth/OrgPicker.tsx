import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, ArrowRight } from 'lucide-react';
import type { LoginOrg } from '../../contexts/AuthContext';

interface OrgPickerProps {
  organizations: LoginOrg[];
  message: string;
  continueLabel?: string;
  onSelect: (org: LoginOrg) => Promise<void>;
  onCancel: () => void;
}

export default function OrgPicker({ organizations, message, continueLabel = 'Continue', onSelect, onCancel }: OrgPickerProps) {
  const [choice, setChoice] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busy = busyKey !== null;

  const submit = async (i: number) => {
    const org = organizations[i];
    if (!org || busy) return;
    setBusyKey(`${org.client_id ?? 'null'}-${org.branch_id ?? 'null'}-${i}`);
    try { await onSelect(org); } finally { setBusyKey(null); }
  };

  return createPortal(
    <div
      className="kx-orgpick"
      role="dialog"
      aria-modal="true"
      aria-label="Select organization and branch"
      onClick={() => { if (!busy) onCancel(); }}
    >
      <section className="kx-orgpick__popup" onClick={e => e.stopPropagation()}>
        <header className="kx-orgpick__brand">
          <KxMark />
          <span className="kx-orgpick__word">KRYPTONE</span>
        </header>

        <div className="kx-orgpick__body">
          <aside className="kx-orgpick__aside">
            <KxTowers />
            <h2>Select Organization<br />&amp; Branch</h2>
            <p>{message}</p>
            <div className="kx-orgpick__dots"><span /><span /></div>
          </aside>

          <div className="kx-orgpick__main">
            <div className="kx-orgpick__head">
              <div className="kx-orgpick__headico"><BuildingIcon /></div>
              <div className="kx-orgpick__headtxt">
                <h2 id="kx-orgpick-title">Choose your organization / branch</h2>
                <p>{message}</p>
              </div>
            </div>

            <div className="kx-orgpick__list" role="radiogroup" aria-labelledby="kx-orgpick-title">
              {organizations.map((org, i) => {
                const key = `${org.client_id ?? 'null'}-${org.branch_id ?? 'null'}-${i}`;
                const on = i === choice;
                const sub = org.branch_name
                  ? `Branch: ${org.branch_name}`
                  : (org.org_name && org.client_id != null ? 'Organization account' : null);
                return (
                  <label
                    key={key}
                    className={`kx-orgpick__row${on ? ' is-on' : ''}`}
                    onDoubleClick={() => { if (!busy) void submit(i); }}
                  >
                    <input
                      type="radio"
                      name="kx-orgpick-account"
                      className="kx-orgpick__radio"
                      checked={on}
                      disabled={busy}
                      onChange={() => setChoice(i)}
                    />
                    <div className="kx-orgpick__ico"><BuildingIcon /></div>
                    <div className="kx-orgpick__txt">
                      <div className="kx-orgpick__namerow">
                        <span className="kx-orgpick__org">{org.org_name || org.name}</span>
                        {org.is_new ? <span className="kx-orgpick__new">NEW</span> : null}
                      </div>
                      {sub ? <span className="kx-orgpick__sub">{sub}</span> : null}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <footer className="kx-orgpick__foot">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="kx-orgpick__btn kx-orgpick__btn--ghost"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !organizations.length}
            aria-busy={busy}
            onClick={() => void submit(choice)}
            className="kx-orgpick__btn kx-orgpick__btn--go"
          >
            {busy ? <Loader2 size={19} className="animate-spin" /> : null}
            {continueLabel}
            {busy ? null : <ArrowRight size={19} />}
          </button>
        </footer>
      </section>
    </div>,
    document.body
  );
}

function KxMark() {
  return (
    <svg className="kx-orgpick__mark" viewBox="0 0 48 48" aria-hidden>
      <defs>
        <linearGradient id="kxBrandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#42ddff" />
          <stop offset="50%" stopColor="#238bff" />
          <stop offset="100%" stopColor="#793ef0" />
        </linearGradient>
      </defs>
      <path d="M5 10 Q5 4 11 4 H18 V21 L33 5 Q35 3 39 4 H46 L27 25 L46 44 H34 L18 29 V39 Q18 44 12 44 H11 Q5 44 5 38 Z" fill="url(#kxBrandGrad)" />
    </svg>
  );
}

function BuildingIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 22h20" />
        <path d="M4 22V10h5v12" />
        <path d="M9 22V3h10v19" />
        <path d="M19 22V12h3v10" />
        <path d="M12 6h1M15 6h1" />
        <path d="M12 9h1M15 9h1" />
        <path d="M12 12h1M15 12h1" />
        <path d="M12 15h1M15 15h1" />
        <path d="M12 18h1M15 18h1" />
        <path d="M6 13h1M6 16h1M6 19h1" />
      </g>
    </svg>
  );
}

function KxTowers() {
  return (
    <svg className="kx-orgpick__art" viewBox="0 0 200 185" aria-hidden>
      <defs>
        <linearGradient id="kxTowerFront" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#269bff" /><stop offset="1" stopColor="#4149d8" />
        </linearGradient>
        <linearGradient id="kxTowerSide" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#5b50eb" /><stop offset="1" stopColor="#252c87" />
        </linearGradient>
        <linearGradient id="kxTowerRoof" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#72edff" /><stop offset="1" stopColor="#3c73ff" />
        </linearGradient>
        <radialGradient id="kxTowerGlow">
          <stop stopColor="#436dff" stopOpacity=".6" />
          <stop offset="1" stopColor="#436dff" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="100" cy="100" rx="95" ry="80" fill="url(#kxTowerGlow)" />
      <ellipse cx="100" cy="161" rx="90" ry="22" fill="#303b99" stroke="#677dff" />

      <path d="M65 30 L100 12 L136 30 L100 48Z" fill="url(#kxTowerRoof)" stroke="#8eeaff" strokeWidth="1.5" />
      <path d="M65 30 L100 48 L100 158 L65 140Z" fill="url(#kxTowerFront)" />
      <path d="M100 48 L136 30 L136 140 L100 158Z" fill="url(#kxTowerSide)" />

      <g fill="#8beaff">
        <path d="M73 48l8 4v10l-8-4z" /><path d="M87 55l8 4v10l-8-4z" />
        <path d="M73 67l8 4v10l-8-4z" /><path d="M87 74l8 4v10l-8-4z" />
        <path d="M73 86l8 4v10l-8-4z" /><path d="M87 93l8 4v10l-8-4z" />
        <path d="M73 105l8 4v10l-8-4z" /><path d="M87 112l8 4v10l-8-4z" />
        <path d="M73 124l8 4v10l-8-4z" /><path d="M87 131l8 4v10l-8-4z" />
      </g>

      <path d="M110 62v20l5-2v-8l8 5 5-3 -9-7 9-12-6 3-7 10v-8z" fill="#d7e9ff" />

      <path d="M34 87L57 75L80 87L57 99Z" fill="#8eb4ff" />
      <path d="M34 87L57 99V166L34 154Z" fill="#248ef2" />
      <path d="M57 99L80 87V154L57 166Z" fill="#3b51d0" />

      <g fill="#8deaff">
        <path d="M40 103l7 4v9l-7-4z" /><path d="M40 119l7 4v9l-7-4z" /><path d="M40 135l7 4v9l-7-4z" />
        <path d="M64 108l8-4v9l-8 4z" /><path d="M64 124l8-4v9l-8 4z" /><path d="M64 140l8-4v9l-8 4z" />
      </g>

      <path d="M130 80L150 70L170 80L150 90Z" fill="#809cff" />
      <path d="M130 80L150 90V155L130 145Z" fill="#416cf3" />
      <path d="M150 90L170 80V145L150 155Z" fill="#3939aa" />

      <g fill="#9cddff">
        <path d="M135 96l8 4v9l-8-4z" /><path d="M135 112l8 4v9l-8-4z" /><path d="M135 128l8 4v9l-8-4z" />
        <path d="M156 99l8-4v9l-8 4z" /><path d="M156 115l8-4v9l-8 4z" /><path d="M156 131l8-4v9l-8 4z" />
      </g>

      <path d="M109 133l17-8v21l-17 9z" fill="#182257" stroke="#91b4ff" />

      <rect x="20" y="139" width="4" height="18" fill="#4a7182" />
      <ellipse cx="22" cy="133" rx="10" ry="15" fill="#388e99" />
      <ellipse cx="20" cy="128" rx="6" ry="9" fill="#58b8b5" />

      <rect x="179" y="139" width="4" height="18" fill="#4a7182" />
      <ellipse cx="181" cy="133" rx="10" ry="15" fill="#388e99" />
      <ellipse cx="179" cy="128" rx="6" ry="9" fill="#58b8b5" />
    </svg>
  );
}

