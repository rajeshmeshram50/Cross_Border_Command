import { useEffect, useRef, useState } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { remindSignature } from '../../../components/evidence-vault/vaultSignActions';
import { salesDocUrl, type SalesDocKind } from './salesDocActions';

type DocEmailOptions = {
  body: Record<string, unknown>;
  success: (data: any) => string;
  failText: string;
  onSent?: (data: any) => void;
};

const docKey = (kind: SalesDocKind, id: number) => `${kind}:${id}`;

export function useDocEmail() {
  const toast = useToast();
  const sendingRef = useRef<Set<string>>(new Set());
  const [sending, setSending] = useState<Set<string>>(new Set());
  const [cooldowns, setCooldowns] = useState<Record<string, number>>({});

  useEffect(() => {
    if (Object.keys(cooldowns).length === 0) return;
    const t = setInterval(() => {
      setCooldowns(m => {
        const now = Date.now();
        const next: Record<string, number> = {};
        for (const [k, v] of Object.entries(m)) if (v > now) next[k] = v;
        return Object.keys(next).length === Object.keys(m).length ? m : next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [cooldowns]);

  const isEmailing = (kind: SalesDocKind, id: number | undefined) => id != null && sending.has(docKey(kind, id));

  const cooldownLeft = (kind: SalesDocKind, id: number | undefined): number => {
    if (id == null) return 0;
    const end = cooldowns[docKey(kind, id)];
    return end ? Math.max(0, Math.ceil((end - Date.now()) / 1000)) : 0;
  };

  const send = async (kind: SalesDocKind, id: number, { body, success, failText, onSent }: DocEmailOptions) => {
    if (!id) { toast.error('Cannot email', 'This record has no server id yet.'); return; }
    const key = docKey(kind, id);
    if (sendingRef.current.has(key)) return;
    const left = cooldownLeft(kind, id);
    if (left > 0) {
      toast.warning('Please wait', `You can email this ${kind === 'pi' ? 'PI' : 'quotation'} again in ${left}s (max 3 per minute).`);
      return;
    }
    sendingRef.current.add(key);
    setSending(s => new Set(s).add(key));
    try {
      const { data } = await api.post(salesDocUrl(kind, id, 'email'), body);
      toast.success('Email sent', success(data));
      onSent?.(data);
    } catch (e: any) {
      if (e?.response?.status === 429) {
        const wait = Number(e?.response?.data?.retry_after_seconds) || 60;
        setCooldowns(m => ({ ...m, [key]: Date.now() + wait * 1000 }));
        toast.warning('Please wait', e?.response?.data?.message ?? `Too many attempts — try again in ${wait}s.`);
      } else {
        toast.error('Email failed', String(e?.response?.data?.message ?? failText));
      }
    } finally {
      sendingRef.current.delete(key);
      setSending(s => { const n = new Set(s); n.delete(key); return n; });
    }
  };

  return { sending, cooldowns, isEmailing, cooldownLeft, send };
}

export function useSignerReminder() {
  const toast = useToast();
  return async (sigId: number): Promise<number | null> => {
    try {
      const count = await remindSignature(sigId);
      toast.success('Reminder sent', 'The signer has been reminded.');
      return count;
    } catch (e: any) {
      toast.error('Reminder failed', e?.response?.data?.message ?? 'Could not send the reminder.');
      return null;
    }
  };
}
