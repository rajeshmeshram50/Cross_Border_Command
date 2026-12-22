import { useEffect, useState } from 'react';
import api from '../../../api';

export type ClmAction = 'view' | 'add' | 'import' | 'export' | 'edit' | 'delete';
type PermMap = Record<string, Record<ClmAction, boolean>>;

// One request per page load; the API answers for the signed-in user.
let cache: PermMap | null = null;
let inflight: Promise<PermMap> | null = null;

function load(): Promise<PermMap> {
  if (cache) return Promise.resolve(cache);
  inflight ??= api.get<{ data?: PermMap }>('/clm/permissions')
    .then(r => (cache = r.data?.data ?? {}))
    .finally(() => { inflight = null; });
  return inflight;
}

/** can('clm.segment', 'add') is false until the permissions have loaded, so no button shows early. */
export function useClmPermissions() {
  const [perms, setPerms] = useState<PermMap | null>(cache);
  useEffect(() => {
    let alive = true;
    load().then(p => { if (alive) setPerms(p); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return {
    loaded: perms !== null,
    can: (module: string, action: ClmAction): boolean => !!perms?.[module]?.[action],
  };
}
