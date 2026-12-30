import type { MutableRefObject } from 'react';
import type { OppHeaderData } from '../SalesMatrixDetail';

export type Currency = { code: string; name: string };
export type CurrencyStore = MutableRefObject<Promise<Currency[]> | null>;

export type PiDocGate = 'ok' | 'incomplete' | 'checking' | 'error';

export const VIEW_ONLY = 'View only — this opportunity is assigned to another user';

export type StageProps = {
  header: OppHeaderData;
  onNext: () => void;
  onStage?: (stage: number) => void;
  reloadLead?: () => Promise<unknown> | void;
  onPiChange?: () => void;
  canEnterNextStage?: () => boolean;
  embedded?: boolean;
  piDocGate?: PiDocGate;
  locked?: boolean;
  refreshTick?: number;
  onProductsChanged?: () => void;
  priceRefreshTick?: number;
  onPricesChanged?: () => void;
  readOnly?: boolean;
  footAction?: HTMLElement | null;
  currencyStore?: CurrencyStore;
};


