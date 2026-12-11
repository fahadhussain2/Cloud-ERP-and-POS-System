import type { AccountingLookups, BankAccountRow } from '@erp/contracts';
import {
  formatMoney,
  PageHeader,
  Panel,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@erp/ui';
import { Archive, ArchiveRestore, Pencil, Plus, Save } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import {
  FormDialog,
  IconButton,
  ListLoad,
  loadState,
  notify,
  Select,
  TextInput,
  Button,
  useLoad,
} from '../ui';
import { accountingRefusal, useAccountingLookups } from './data';

// Bank accounts (W2-23 part A, D-131): the shop's banks, wallets and card clearing, each with its ledger account under
// Cash and bank, its balance and the payment methods that take money into it. Whoever may edit the chart (owner
// answer 3) adds one (its ledger account is made with it), renames one, and stops one that is empty and unused.

const KINDS = ['bank', 'wallet', 'card_clearing'] as const;

export function BankAccountsScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const [version, setVersion] = useState(0);
  const lookupsLoad = useAccountingLookups(api, version);
  const lookups = lookupsLoad.data;
  const [editing, setEditing] = useState<BankAccountRow | 'new' | null>(null);
  // Loading (W2-44 part C, D-153): grey rows until the banks are in, dimmed while they load again after a change, and
  // a failure with Try again.
  const rowsLoad = useLoad<BankAccountRow[]>(api, '/api/accounting/bank-accounts', version);
  const rows = rowsLoad.data;
  const chart = lookups?.can.chart ?? false;
  const toggle = async (row: BankAccountRow) => {
    const res = await api('PATCH', `/api/accounting/bank-accounts/${encodeURIComponent(row.id)}`, {
      active: !row.active,
    });
    if (res.status === 200) {
      // W2-26 (D-138): every save says so.
      notify.done(
        t(row.active ? 'accounting.accounts.stopped' : 'accounting.accounts.resumed', { name: row.name }),
      );
      return setVersion((v) => v + 1);
    }
    if (lookups) notify.problem(bankRefusal(t, lookups, res.body));
  };
  return (
    <>
      <PageHeader
        title={t('accounting.banks.title')}
        help={t('accounting.banks.help')}
        actions={
          chart && (
            <Button icon={Plus} onClick={() => setEditing('new')}>
              {t('accounting.banks.new')}
            </Button>
          )
        }
      />
      <Panel className="overflow-x-auto px-1.5 pb-2.5">
        <ListLoad
          state={loadState(lookupsLoad, rowsLoad)}
          what={t('accounting.banks.title')}
          columns={chart ? 6 : 5}
        >
          {rows && lookups && (
            <Table aria-label={t('accounting.banks.title')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('accounting.banks.name')}</TableHead>
                  <TableHead>{t('accounting.banks.kind')}</TableHead>
                  <TableHead>{t('accounting.banks.account')}</TableHead>
                  <TableHead>{t('accounting.banks.methods')}</TableHead>
                  <TableHead className="text-end">{t('accounting.accounts.balance')}</TableHead>
                  {chart && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      {r.name}{' '}
                      {!r.active && (
                        <StatusChip tone="neutral">{t('accounting.accounts.inactive')}</StatusChip>
                      )}
                    </TableCell>
                    <TableCell>{t(`accounting.banks.kinds.${r.kind}`)}</TableCell>
                    <TableCell className="font-mono">{r.accountCode}</TableCell>
                    <TableCell>{r.methods.length > 0 ? r.methods.join(', ') : '—'}</TableCell>
                    <TableCell className="text-end tabular-nums">
                      {formatMoney(r.balance, lookups.money)}
                    </TableCell>
                    {chart && (
                      <TableCell className="w-0 whitespace-nowrap text-end">
                        <IconButton
                          icon={Pencil}
                          label={`${t('accounting.banks.rename')} ${r.name}`}
                          onClick={() => setEditing(r)}
                        />
                        <IconButton
                          icon={r.active ? Archive : ArchiveRestore}
                          label={`${r.active ? t('accounting.banks.deactivate') : t('accounting.banks.activate')} ${r.name}`}
                          onClick={() => void toggle(r)}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ListLoad>
      </Panel>
      {editing !== null && (
        <BankDialog
          api={api}
          bank={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

/** Why the server refused: which methods still use the bank, or what it still holds. */
function bankRefusal(
  t: ReturnType<typeof useTranslation>['t'],
  lookups: AccountingLookups,
  body: unknown,
): string {
  const b = body as { error?: string; methods?: string[]; balance?: number } | null;
  if (b?.error === 'bank_in_use')
    return t('accounting.errors.bank_in_use', { methods: (b.methods ?? []).join(', ') });
  if (b?.error === 'bank_has_balance')
    return t('accounting.errors.bank_has_balance', { amount: formatMoney(b.balance ?? 0, lookups.money) });
  return accountingRefusal(t, body);
}

function BankDialog({
  api,
  bank,
  onClose,
  onDone,
}: {
  api: Api;
  bank: BankAccountRow | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(bank?.name ?? '');
  const [kind, setKind] = useState<(typeof KINDS)[number]>(bank?.kind ?? 'bank');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const r =
      bank === null
        ? await api('POST', '/api/accounting/bank-accounts', { name, kind })
        : await api('PATCH', `/api/accounting/bank-accounts/${encodeURIComponent(bank.id)}`, { name });
    setBusy(false);
    if (r.status === 201 || r.status === 200) {
      notify.done(
        t(bank === null ? 'accounting.banks.added' : 'accounting.banks.saved', { name: name.trim() }),
      );
      return onDone();
    }
    notify.problem(accountingRefusal(t, r.body));
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={bank === null ? t('accounting.banks.new') : t('accounting.banks.rename')}
      description={bank === null ? t('accounting.banks.dialogHelp') : t('accounting.banks.renameHelp')}
      actionLabel={t('accounting.new.save')}
      actionIcon={Save}
      cancelLabel={t('accounting.cancel')}
      busy={busy}
      onSubmit={() => void submit()}
    >
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <TextInput
          label={t('accounting.banks.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Select
          label={t('accounting.banks.kind')}
          value={kind}
          disabled={bank !== null}
          onValueChange={(v) => setKind(v as (typeof KINDS)[number])}
          options={KINDS.map((k) => ({ value: k, label: t(`accounting.banks.kinds.${k}`) }))}
        />
      </div>
    </FormDialog>
  );
}
