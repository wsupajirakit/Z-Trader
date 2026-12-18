import { api } from './client';
import type {
  ActivateCtraderAccountRequest,
  CtraderAccounts,
  CtraderActivateResult,
  CtraderFollowUp,
  CtraderSavedAccount,
  CtraderTestResult,
  SaveCtraderAccountRequest,
  UpdateCtraderAccountRequest,
} from './types';

const base = '/api/ctrader-accounts';
const one = (id: string) => `${base}/${encodeURIComponent(id)}`;

/** Settings, cTrader account: the accounts saved in the app and the choice of the one in use */
export const ctraderAccountsApi = {
  list: (signal?: AbortSignal) => api.get<CtraderAccounts>(base, { signal }),
  create: (body: SaveCtraderAccountRequest) =>
    api.post<CtraderSavedAccount & CtraderFollowUp>(base, body),
  update: (id: string, body: UpdateCtraderAccountRequest) =>
    api.patch<CtraderSavedAccount & CtraderFollowUp>(one(id), body),
  remove: (id: string) => api.delete<{ removed: true; label: string }>(one(id)),
  /** "Test connection": `id` = "environment" or a saved account; it changes nothing */
  test: (id: string) => api.post<CtraderTestResult>(`${one(id)}/test`, {}),
  activate: (body: ActivateCtraderAccountRequest) =>
    api.post<CtraderActivateResult>(`${base}/activate`, body),
};
