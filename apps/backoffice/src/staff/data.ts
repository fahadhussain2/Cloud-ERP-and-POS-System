import type { RoleAssignment, RoleSummary, UserSummary } from '@erp/contracts';
import type { TFunction } from 'i18next';
import { useCallback, useState } from 'react';

import type { Api } from '../api';
import { loadState, useLoad, type LoadState } from '../ui/load';

// What the Staff screens read (W1-04): people for everyone with the screen; roles and branches only for those who
// may change people (admin.users), so a manager never asks for them.

export interface Branch {
  id: string;
  code: string;
  name: string;
}

export interface StaffData {
  users: UserSummary[] | null;
  roles: RoleSummary[];
  branches: Branch[];
  /** People, and for an admin roles and branches, as one load (W2-44 part C): a failure says so. */
  state: LoadState;
  /** Reads them again; the last ones stay, dimmed, until the answers come. */
  reload: () => void;
}

export function useStaffData(api: Api, canAdmin: boolean): StaffData {
  const [version, setVersion] = useState(0);
  const users = useLoad<UserSummary[]>(api, '/api/users', version);
  const roles = useLoad<RoleSummary[]>(api, canAdmin ? '/api/roles' : null, version);
  const branches = useLoad<Branch[]>(api, canAdmin ? '/api/branches' : null, version);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return {
    users: users.data,
    roles: roles.data ?? [],
    branches: branches.data ?? [],
    state: canAdmin ? loadState(users, roles, branches) : loadState(users),
    reload,
  };
}

/** The words for a refusal from the user-admin API, or the generic error. */
export function refusalText(t: TFunction, exists: (key: string) => boolean, body: unknown): string {
  const b = body as { error?: string; field?: string } | null;
  if (b?.error === 'duplicate' && b.field && exists(`staff.errors.duplicate_${b.field}`))
    return t(`staff.errors.duplicate_${b.field}`);
  if (b?.error && exists(`staff.errors.${b.error}`)) return t(`staff.errors.${b.error}`);
  return t('app.error');
}

/** The value a branch select uses for "all branches" (`branchId: null`). */
export const ALL_BRANCHES = 'all';
export const branchValue = (id: string | null) => id ?? ALL_BRANCHES;
export const branchFromValue = (v: string) => (v === ALL_BRANCHES ? null : v);

/** Checks or unchecks a role: checking adds it for `branchId`; unchecking removes it in every branch. */
export function toggleRole(
  assignments: readonly RoleAssignment[],
  roleId: string,
  on: boolean,
  branchId: string | null,
): RoleAssignment[] {
  const without = assignments.filter((a) => a.roleId !== roleId);
  return on ? [...without, { roleId, branchId }] : without;
}
