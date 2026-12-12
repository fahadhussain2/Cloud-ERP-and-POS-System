import type { RoleAssignment, UserSummary } from '@erp/contracts';
import { PageHeader, Panel, StatusChip } from '@erp/ui';
import { KeyRound, Save, UserCheck, UserX, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { href, useLeaveGuard } from '../router';
import { ActionBar, ConfirmDialog as AskDialog, Button, notify, RecordWait, TextInput } from '../ui';
import { refusalText, useStaffData } from './data';
import { ConfirmDialog, PasswordDialog, RolePicker, TemporaryPinDialog } from './dialogs';
import { accessChip, pinChip } from './StaffScreen';

// One person (W1-04): details, roles and branch, back-office password, counter PIN, deactivate. Managers see only the
// PIN; everything else needs admin.users. W2-15 (D-127): the back office's own controls; results and refusals are
// toasts, a duplicate at its field (owner answer 6). W2-41 (D-151): details and roles are one form with one Save, all
// or nothing; a bar names what is unsaved, and leaving with changes asks first. Password and PIN act at once.

type Dialog = 'pin' | 'password' | 'removePassword' | 'deactivate' | 'reactivate' | null;

export function PersonScreen({
  api,
  id,
  permissions,
}: {
  api: Api;
  id: string;
  permissions: readonly string[];
}) {
  const { t } = useTranslation();
  const canAdmin = permissions.includes('admin.users');
  const { users, roles, branches, state, reload } = useStaffData(api, canAdmin);
  const person = users?.find((u) => u.id === id) ?? null;
  const [dialog, setDialog] = useState<Dialog>(null);

  const back = (
    <a
      href={href.staff}
      className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
    >
      ← {t('staff.back')}
    </a>
  );
  // Loading (W2-44 part C, D-153): the labels with grey values until the people are in; a failure with Try again.
  if (state.failure || users === null)
    return (
      <RecordWait
        state={state}
        eyebrow={back}
        kind={t('staff.one')}
        what={t('staff.what')}
        labels={[t('staff.name'), t('staff.shortCode'), t('staff.roles'), t('staff.pinState')]}
      />
    );
  if (!person) return <PageHeader eyebrow={back} title={t('staff.notFound')} />;

  const done = (text: string) => {
    setDialog(null);
    notify.done(text);
    reload();
  };
  const name = person.fullName;
  const active = person.status === 'active';
  const pin = pinChip(t, person);
  const access = accessChip(t, person);

  return (
    <>
      <PageHeader
        eyebrow={back}
        title={name}
        help={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{person.username}</span>
            <StatusChip tone={active ? 'ok' : 'bad'}>{t(`staff.statuses.${person.status}`)}</StatusChip>
          </span>
        }
        actions={
          canAdmin &&
          (active ? (
            <Button variant="outline" icon={UserX} onClick={() => setDialog('deactivate')}>
              {t('staff.deactivate')}
            </Button>
          ) : (
            <Button variant="outline" icon={UserCheck} onClick={() => setDialog('reactivate')}>
              {t('staff.reactivate')}
            </Button>
          ))
        }
      />

      {canAdmin && (
        <PersonForm
          // A reload after saving brings the server's view: start again from it.
          key={JSON.stringify([person.fullName, person.shortCode, person.email, person.roles])}
          api={api}
          person={person}
          roles={roles}
          branches={branches}
          onSaved={(fullName) => done(t('staff.form.saved', { name: fullName }))}
        />
      )}

      <p className="m-0 mt-1 text-sm text-muted-foreground">{t('staff.form.instant')}</p>
      <div className="grid grid-cols-1 items-start gap-2.5 lg:grid-cols-2">
        {canAdmin && (
          <Panel title={t('staff.password.title')}>
            <div className="flex flex-col gap-3 px-3.5 pb-3.5">
              <p className="m-0 flex flex-wrap items-center gap-2">
                <StatusChip tone={access.tone}>{access.text}</StatusChip>
                {t(person.hasPassword ? 'staff.password.has' : 'staff.password.none', { name })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" icon={KeyRound} onClick={() => setDialog('password')}>
                  {person.hasPassword ? t('staff.password.reset') : t('staff.password.give')}
                </Button>
                {person.hasPassword && (
                  <Button variant="outline" onClick={() => setDialog('removePassword')}>
                    {t('staff.password.remove')}
                  </Button>
                )}
              </div>
            </div>
          </Panel>
        )}
        <Panel title={t('staff.pinTitle')}>
          <div className="flex flex-col gap-3 px-3.5 pb-3.5">
            <p className="m-0">
              <StatusChip tone={pin.tone}>{pin.text}</StatusChip>
            </p>
            <p className="m-0 text-muted-foreground">{t('staff.pinHelp')}</p>
            {active && person.canGivePin && (
              <div>
                <Button variant="outline" icon={KeyRound} onClick={() => setDialog('pin')}>
                  {t('staff.give')}
                </Button>
              </div>
            )}
          </div>
        </Panel>
      </div>

      <TemporaryPinDialog
        api={api}
        person={dialog === 'pin' ? person : null}
        onOpenChange={(o) => !o && setDialog(null)}
        onSaved={() => done(t('staff.saved', { name }))}
      />
      {canAdmin && (
        <>
          <PasswordDialog
            api={api}
            person={person}
            open={dialog === 'password'}
            onOpenChange={(o) => !o && setDialog(null)}
            onSaved={() => done(t('staff.password.saved', { name }))}
          />
          <ConfirmDialog
            api={api}
            open={dialog === 'removePassword'}
            onOpenChange={(o) => !o && setDialog(null)}
            title={t('staff.password.remove')}
            text={t('staff.password.removeConfirm', { name })}
            actionLabel={t('staff.password.remove')}
            call={['DELETE', `/api/users/${person.id}/password`]}
            onDone={() => done(t('staff.password.removed', { name }))}
          />
          <ConfirmDialog
            api={api}
            open={dialog === 'deactivate'}
            onOpenChange={(o) => !o && setDialog(null)}
            title={t('staff.deactivate')}
            text={t('staff.deactivateConfirm', { name })}
            actionLabel={t('staff.deactivate')}
            call={['POST', `/api/users/${person.id}/deactivate`]}
            tone="danger"
            onDone={() => done(t('staff.deactivated', { name }))}
          />
          <ConfirmDialog
            api={api}
            open={dialog === 'reactivate'}
            onOpenChange={(o) => !o && setDialog(null)}
            title={t('staff.reactivate')}
            text={t('staff.reactivateConfirm', { name })}
            actionLabel={t('staff.reactivate')}
            call={['POST', `/api/users/${person.id}/reactivate`]}
            onDone={() => done(t('staff.reactivated', { name }))}
          />
        </>
      )}
    </>
  );
}

/** What is held: each role with its branch, comparable with another list in any order. */
const assignmentsOf = (person: UserSummary): RoleAssignment[] =>
  person.roles.map((r) => ({ roleId: r.roleId, branchId: r.branchId }));
const sameRoles = (a: readonly RoleAssignment[], b: readonly RoleAssignment[]) => {
  const key = (x: RoleAssignment) => `${x.roleId}|${x.branchId ?? ''}`;
  const left = a.map(key).sort();
  const right = b.map(key).sort();
  return left.length === right.length && left.every((k, i) => k === right[i]);
};

/** Details and roles together, saved with one Save in one request (W2-41, D-151). */
function PersonForm({
  api,
  person,
  roles,
  branches,
  onSaved,
}: {
  api: Api;
  person: UserSummary;
  roles: Parameters<typeof RolePicker>[0]['roles'];
  branches: Parameters<typeof RolePicker>[0]['branches'];
  onSaved: (fullName: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const saved = {
    fullName: person.fullName,
    shortCode: person.shortCode ?? '',
    email: person.email ?? '',
    roles: assignmentsOf(person),
  };
  const [fullName, setFullName] = useState(saved.fullName);
  const [shortCode, setShortCode] = useState(saved.shortCode);
  const [email, setEmail] = useState(saved.email);
  const [value, setValue] = useState<RoleAssignment[]>(saved.roles);
  const [problems, setProblems] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  const changed = {
    fullName: fullName !== saved.fullName,
    shortCode: shortCode !== saved.shortCode,
    email: email !== saved.email,
  };
  const rolesChanged = !sameRoles(value, saved.roles);
  // What is unsaved, in the page's order: the fields, then each role whose assignments differ.
  const names = [
    ...(changed.fullName ? [t('staff.fullName')] : []),
    ...(changed.shortCode ? [t('staff.shortCode')] : []),
    ...(changed.email ? [t('staff.form.emailName')] : []),
    ...roles
      .filter(
        (r) =>
          !sameRoles(
            value.filter((a) => a.roleId === r.id),
            saved.roles.filter((a) => a.roleId === r.id),
          ),
      )
      .map((r) => t('staff.form.roleChange', { name: r.name })),
  ];
  const dirty = names.length > 0;
  const guard = useLeaveGuard(dirty);

  const reset = () => {
    setFullName(saved.fullName);
    setShortCode(saved.shortCode);
    setEmail(saved.email);
    setValue(saved.roles);
    setProblems({});
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (fullName.trim() === '') return setProblems({ fullName: t('staff.problems.fullName') });
    setBusy(true);
    setProblems({});
    const r = await api('PATCH', `/api/users/${person.id}`, {
      fullName: fullName.trim(),
      shortCode: shortCode.trim() || null,
      email: email.trim() || null,
      ...(rolesChanged ? { roles: value } : {}),
    });
    setBusy(false);
    if (r.status === 204) return onSaved(fullName.trim());
    const text = refusalText(t, (k) => i18n.exists(k), r.body);
    // A duplicate short code or email shows at its field; anything else is a toast. Nothing was saved either way.
    const b = r.body as { error?: string; field?: string } | null;
    if (b?.error === 'duplicate' && b.field) setProblems({ [b.field]: text });
    else notify.problem(text);
  };
  const mark = (on: boolean) => (on ? t('staff.form.changed') : undefined);

  return (
    <form className="contents" onSubmit={(e) => void save(e)} noValidate>
      <div className="grid grid-cols-1 items-start gap-2.5 lg:grid-cols-2">
        <Panel title={t('staff.details')}>
          <div className="flex flex-col gap-3 px-3.5 pb-3.5">
            <TextInput
              label={t('staff.fullName')}
              hint={mark(changed.fullName)}
              error={problems['fullName']}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              maxLength={120}
            />
            <TextInput
              label={t('staff.username')}
              hint={t('staff.form.usernameFixed')}
              value={person.username}
              readOnly
              disabled
              className="font-mono"
            />
            <TextInput
              label={t('staff.shortCodeField')}
              hint={mark(changed.shortCode)}
              error={problems['shortCode']}
              value={shortCode}
              onChange={(e) => setShortCode(e.target.value)}
              maxLength={8}
              className="font-mono"
            />
            <TextInput
              label={t('staff.email')}
              hint={mark(changed.email)}
              error={problems['email']}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={254}
            />
          </div>
        </Panel>
        <Panel title={t('staff.roles')}>
          <div className="flex flex-col gap-3 px-3.5 pb-3.5">
            <RolePicker
              roles={roles}
              branches={branches}
              value={value}
              onChange={setValue}
              saved={saved.roles}
            />
          </div>
        </Panel>
      </div>
      {dirty && (
        // Last on the page, below the password and PIN, as the mockup has it: the page is a flex column.
        <ActionBar label={t('staff.form.bar')} className="order-last">
          <span className="text-sm font-semibold">
            {t('staff.form.changes', { count: names.length, names: names.join(', ') })}
          </span>
          <span className="ms-auto flex gap-2">
            <Button type="button" variant="outline" icon={X} onClick={reset} disabled={busy}>
              {t('staff.form.cancel')}
            </Button>
            <Button type="submit" icon={Save} busy={busy} disabled={busy}>
              {t('staff.form.save')}
            </Button>
          </span>
        </ActionBar>
      )}
      <AskDialog
        open={guard.asking !== null}
        onOpenChange={(open) => !open && guard.stay()}
        title={t('staff.form.discardTitle')}
        actionLabel={t('staff.form.discard')}
        cancelLabel={t('staff.form.keep')}
        tone="danger"
        busy={false}
        onConfirm={() => guard.asking !== null && guard.leave(guard.asking)}
      >
        {t('staff.form.discardText')}
      </AskDialog>
    </form>
  );
}
