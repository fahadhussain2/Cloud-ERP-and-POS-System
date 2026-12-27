import type { BankAccountRow, PaymentMethodRow } from '@erp/contracts';
import { cn, PageHeader } from '@erp/ui';
import { ArrowUp, Lock, Pencil, Save } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import {
  Checkbox,
  FormDialog,
  IconButton,
  ListLoad,
  loadState,
  notify,
  Switch,
  Table,
  TableBody,
  TableBox,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useLoad,
} from '../ui';
import { accountingRefusal, useAccountingLookups } from './data';

// Payment methods (W2-23 part B, D-131): the banks each non-cash method takes money into, in the order the cashier sees
// them. The first is also where a payment that names no bank goes (owner answer 6). Whoever may edit the chart sets
// them (owner answer 3); a financial-report reader sees them. Cash and on account take no bank.
//
// The switch shows or hides a method at the counters (W2-69, D-177), saved at once: it is undone the same way. Cash and
// on account are always on.

export function PaymentMethodsScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const [version, setVersion] = useState(0);
  const lookupsLoad = useAccountingLookups(api, version);
  const [editing, setEditing] = useState<PaymentMethodRow | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // Loading (W2-44 part C, D-153): grey rows until the methods and banks are in, dimmed while they load again after a
  // change, and a failure with Try again.
  const methodsLoad = useLoad<PaymentMethodRow[]>(api, '/api/accounting/payment-methods', version);
  const banksLoad = useLoad<BankAccountRow[]>(api, '/api/accounting/bank-accounts', version);
  const methods = methodsLoad.data;
  const banks = banksLoad.data ?? [];
  const chart = lookupsLoad.data?.can.chart ?? false;
  const show = async (m: PaymentMethodRow, active: boolean) => {
    if (saving !== null) return;
    setSaving(m.id);
    const r = await api('PUT', `/api/accounting/payment-methods/${encodeURIComponent(m.id)}`, { active });
    setSaving(null);
    if (r.status !== 200) return notify.problem(accountingRefusal(t, r.body));
    notify.done(t(`accounting.paymentMethods.${active ? 'shown' : 'hidden'}`, { method: m.name }));
    setVersion((v) => v + 1);
  };
  return (
    <>
      <PageHeader title={t('accounting.paymentMethods.title')} help={t('accounting.paymentMethods.help')} />
      <TableBox>
        <ListLoad
          state={loadState(lookupsLoad, methodsLoad, banksLoad)}
          what={t('accounting.paymentMethods.title')}
          columns={chart ? 4 : 3}
        >
          {methods && (
            <Table aria-label={t('accounting.paymentMethods.title')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('accounting.paymentMethods.method')}</TableHead>
                  <TableHead>{t('accounting.paymentMethods.banks')}</TableHead>
                  <TableHead>{t('accounting.paymentMethods.atCounter')}</TableHead>
                  {chart && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {methods.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className={cn(!m.active && 'text-muted-foreground')}>{m.name}</TableCell>
                    <TableCell>
                      {m.takesBanks
                        ? m.banks.map((b, i) => `${i + 1}. ${b.name}`).join(', ') || '—'
                        : t('accounting.paymentMethods.noBanks')}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {m.takesBanks ? (
                        <Switch
                          label={`${m.name}: ${t('accounting.paymentMethods.atCounter')}`}
                          checked={m.active}
                          busy={saving === m.id}
                          disabled={!chart}
                          onCheckedChange={(on) => void show(m, on)}
                        />
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                          <Lock aria-hidden className="size-3.5" />
                          {t('accounting.paymentMethods.alwaysOn')}
                        </span>
                      )}
                    </TableCell>
                    {chart && (
                      <TableCell className="w-0 whitespace-nowrap text-end">
                        {m.takesBanks && (
                          <IconButton
                            icon={Pencil}
                            label={`${t('accounting.paymentMethods.edit')} ${m.name}`}
                            onClick={() => setEditing(m)}
                          />
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ListLoad>
      </TableBox>
      {editing !== null && (
        <BanksDialog
          api={api}
          method={editing}
          banks={banks.filter((b) => b.active)}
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

/** A method's banks: ticked ones in order, each movable up; the others after them. Only banks in use are offered. */
function BanksDialog({
  api,
  method,
  banks,
  onClose,
  onDone,
}: {
  api: Api;
  method: PaymentMethodRow;
  banks: BankAccountRow[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<string[]>(method.banks.map((b) => b.id));
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) =>
    banks.find((b) => b.id === id)?.name ?? method.banks.find((b) => b.id === id)?.name;
  const others = banks.filter((b) => !chosen.includes(b.id));
  const toggle = (id: string, on: boolean) =>
    setChosen((c) => (on ? (c.includes(id) ? c : [...c, id]) : c.filter((x) => x !== id)));
  const moveUp = (i: number) =>
    setChosen((c) => {
      const next = [...c];
      [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
      return next;
    });
  const submit = async () => {
    setBusy(true);
    const r = await api('PUT', `/api/accounting/payment-methods/${encodeURIComponent(method.id)}/banks`, {
      banks: chosen,
    });
    setBusy(false);
    if (r.status === 200) {
      // W2-26 (D-138): every save says so.
      notify.done(t('accounting.paymentMethods.saved', { method: method.name }));
      return onDone();
    }
    notify.problem(accountingRefusal(t, r.body));
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('accounting.paymentMethods.dialogTitle', { method: method.name })}
      description={t('accounting.paymentMethods.dialogHelp')}
      actionLabel={t('accounting.new.save')}
      actionIcon={Save}
      cancelLabel={t('accounting.cancel')}
      busy={busy}
      onSubmit={() => void submit()}
    >
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {chosen.map((id, i) => (
          <li key={id} className="flex items-center gap-2">
            <span className="w-5 text-end font-mono text-sm text-muted-foreground tabular-nums">
              {i + 1}.
            </span>
            <Checkbox
              label={nameOf(id) ?? id}
              checked
              onCheckedChange={(on) => toggle(id, on)}
              className="flex-1"
            />
            {i > 0 && (
              <IconButton
                icon={ArrowUp}
                label={`${t('accounting.paymentMethods.moveUp')} ${nameOf(id) ?? id}`}
                onClick={() => moveUp(i)}
              />
            )}
          </li>
        ))}
        {others.map((b) => (
          <li key={b.id} className="flex items-center gap-2">
            <span className="w-5" />
            <Checkbox label={b.name} checked={false} onCheckedChange={(on) => toggle(b.id, on)} />
          </li>
        ))}
      </ol>
    </FormDialog>
  );
}
