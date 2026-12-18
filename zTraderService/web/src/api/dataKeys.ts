import { api } from './client';
import type { CreatedDataKey, DataKey } from './types';

const base = '/api/data-keys';

/** Settings, Data access keys (admin): the read-only keys of the research routes */
export const dataKeysApi = {
  list: (signal?: AbortSignal) => api.get<DataKey[]>(base, { signal }),
  create: (body: { label: string; expiresInDays: number }) =>
    api.post<CreatedDataKey>(base, body),
  revoke: (id: string) =>
    api.delete<DataKey>(`${base}/${encodeURIComponent(id)}`),
};
