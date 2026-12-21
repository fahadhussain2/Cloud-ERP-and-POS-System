import type { FitterDetail, FitterLookups, FitterRow } from '@erp/contracts';
import { formatMoney, PageHeader, Panel, StatusChip } from '@erp/ui';
import { Pencil, Plus, Save, UserCheck, UserX } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { href, navigate } from '../router';
import {
  Button,
  ConfirmDialog,
  FIELD_LABEL,
  FormDialog,
  IconButton,
  isMissing,
  ListLoad,
  ListToolbar,
  loadState,
  notify,
  RecordWait,
  Table,
  TableActions,
  TableBody,
  TableBox,
  TableBoxTop,
  TableCell,
  TableCount,
  TableHead,
  TableHeader,
  TableRow,
  TextInput,
  UpdatingNote,
  useLoad,
} from '../ui';
import { useDates } from '../ui/dates';
import { fitterRefusal, useFitterLookups } from './data';

// Sales › Fitters (W2-39, D-149; mockup F5–F7): the fitters who fit parts outside the shop, with today's jobs, what
// the desk paid them today and what the shop owes each (with the part still waiting for a bill's cash). The owner and
// the manager keep the list (answer 3, `fitters.edit`); a fitter's page shows the ledger. Built on the Suppliers
// screens: icon row actions, the search in the table's toolbar, problems at their field and results in a toast. A
// fitter the shop still owes can't be deactivated. There is no Delete: a fitter's Labour Charges are on bills.

export function FittersScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const lookupsLoad = useFitterLookups(api);
  const lookups = lookupsLoad.data;
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [version, setVersion] = useState(0);
  // Loading (W2-44 part C, D-153): the header and the toolbar at once, grey rows until the list is in, the list dimmed
  // while it loads again (after a change), and a failure with Try again, never an empty list.
  const listLoad = useLoad<{ fitters: FitterRow[] }>(api, '/api/fitters', version);
  const list = listLoad.data?.fitters ?? null;
  const state = loadState(lookupsLoad, listLoad);
  const reload = () => setVersion((v) => v + 1);

  // Search by code or name, every word somewhere in either.
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown =
    list?.filter((f) => words.every((w) => `${f.code} ${f.name}`.toLowerCase().includes(w))) ?? null;
  return (
    <>
      <PageHeader
        title={t('fitters.title')}
        help={t('fitters.help')}
        actions={
          <Button icon={Plus} onClick={() => setAdding(true)}>
            {t('fitters.add')}
          </Button>
        }
      />
      <FitterDialog
        api={api}
        open={adding}
        onOpenChange={setAdding}
        onDone={(id, name) => {
          setAdding(false);
          notify.done(t('fitters.added', { name }));
          if (id) navigate(href.fitter(id));
        }}
      />
      <ListToolbar
        search={{ label: t('fitters.search'), value: text, onChange: setText }}
        end={state.updating && <UpdatingNote />}
      />
      <TableBox className="overflow-hidden" busy={state.updating}>
        <ListLoad state={state} bar={false} what={t('fitters.title')} columns={7}>
          {shown &&
            lookups &&
            (shown.length === 0 ? (
              <p className="m-0 p-4 text-muted-foreground">
                {t(words.length ? 'fitters.noMatch' : 'fitters.empty')}
              </p>
            ) : (
              <Table aria-label={t('fitters.title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('fitters.fields.code')}</TableHead>
                    <TableHead>{t('fitters.fields.name')}</TableHead>
                    <TableHead>{t('fitters.fields.phones')}</TableHead>
                    <TableHead className="text-end">{t('fitters.jobs')}</TableHead>
                    <TableHead className="text-end">{t('fitters.paidToday')}</TableHead>
                    <TableHead className="text-end">{t('fitters.owed')}</TableHead>
                    <TableHead>
                      <span className="sr-only">{t('fitters.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((f) => (
                    <TableRow key={f.id}>
                      <TableCell className="font-mono">{f.code}</TableCell>
                      <TableCell className="min-w-44">
                        <a
                          href={href.fitter(f.id)}
                          className="font-semibold text-ink underline-offset-4 hover:underline"
                        >
                          {f.name}
                        </a>
                        {f.status === 'inactive' && (
                          <span className="ms-2 inline-block">
                            <StatusChip tone="neutral">{t('fitters.inactive')}</StatusChip>
                          </span>
                        )}
                      </TableCell>
                      <TableCell>{f.phones.join(', ') || '—'}</TableCell>
                      <TableCell className="text-end tabular-nums">{f.jobs}</TableCell>
                      <TableCell className="text-end tabular-nums">
                        {f.paidToday === 0 ? '—' : formatMoney(f.paidToday, lookups.money)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {f.owed < 0
                          ? t('fitters.owesShopShort', { amount: formatMoney(-f.owed, lookups.money) })
                          : formatMoney(f.owed, lookups.money)}
                        {f.waiting > 0 && (
                          <span className="block text-xs text-muted-foreground">
                            {t('fitters.waiting', { amount: formatMoney(f.waiting, lookups.money) })}
                          </span>
                        )}
                      </TableCell>
                      <TableActions>
                        <FitterActions api={api} row={f} money={lookups.money} onDone={reload} />
                      </TableActions>
                    </TableRow>
                  ))}
                </TableBody>
                <TableCount columns={7} label={t('fitters.title')} count={shown.length} />
              </Table>
            ))}
        </ListLoad>
      </TableBox>
    </>
  );
}

type Action = 'edit' | 'status';

/** A row's Edit and Deactivate or Reactivate, as icons; each reads the fitter first, for the row version. */
function FitterActions({
  api,
  row,
  money,
  onDone,
}: {
  api: Api;
  row: FitterRow;
  money: FitterLookups['money'];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Action | null>(null);
  const [fitter, setFitter] = useState<FitterDetail['fitter'] | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async (action: Action) => {
    const r = await api('GET', `/api/fitters/${encodeURIComponent(row.id)}`);
    if (r.status !== 200) return notify.problem(fitterRefusal(t, r.body));
    setFitter((r.body as FitterDetail).fitter);
    setOpen(action);
  };
  const close = () => setOpen(null);
  const deactivating = row.status === 'active';
  const statusLabel = t(deactivating ? 'fitters.deactivate' : 'fitters.reactivate');

  const changeStatus = async () => {
    if (!fitter) return;
    setBusy(true);
    const r = await api('PATCH', `/api/fitters/${encodeURIComponent(row.id)}`, {
      rowVersion: fitter.rowVersion,
      status: deactivating ? 'inactive' : 'active',
    });
    setBusy(false);
    if (r.status !== 200) return notify.problem(fitterRefusal(t, r.body, money));
    close();
    notify.done(t(deactivating ? 'fitters.deactivated' : 'fitters.reactivated', { name: row.name }));
    onDone();
  };

  return (
    <span className="inline-flex justify-end gap-0.5">
      <IconButton
        icon={Pencil}
        label={`${t('fitters.edit')} ${row.name}`}
        onClick={() => void start('edit')}
      />
      <IconButton
        icon={deactivating ? UserX : UserCheck}
        label={`${statusLabel} ${row.name}`}
        onClick={() => void start('status')}
      />
      {fitter && (
        <FitterDialog
          api={api}
          fitter={fitter}
          open={open === 'edit'}
          onOpenChange={(o) => !o && close()}
          onDone={(_, name) => {
            close();
            notify.done(t('fitters.saved', { name }));
            onDone();
          }}
        />
      )}
      <ConfirmDialog
        open={open === 'status'}
        onOpenChange={(o) => !o && close()}
        title={t(deactivating ? 'fitters.deactivateTitle' : 'fitters.reactivateTitle', { name: row.name })}
        actionLabel={statusLabel}
        actionIcon={deactivating ? UserX : UserCheck}
        cancelLabel={t('fitters.cancel')}
        busy={busy}
        onConfirm={() => void changeStatus()}
      >
        {t(deactivating ? 'fitters.deactivateText' : 'fitters.reactivateText')}
      </ConfirmDialog>
    </span>
  );
}

type FitterForm = { code: string; name: string; phones: string; notes: string };

/** A new fitter, or a fitter's details, in a dialog. The code is suggested (the next F number) and never changes. */
function FitterDialog({
  api,
  fitter,
  open,
  onOpenChange,
  onDone,
}: {
  api: Api;
  fitter?: FitterDetail['fitter'];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The fitter's id (null when it can't be told) and name, once saved. */
  onDone: (id: string | null, name: string) => void;
}) {
  const { t } = useTranslation();
  const blank = (): FitterForm => ({
    code: fitter?.code ?? '',
    name: fitter?.name ?? '',
    phones: fitter?.phones.join(', ') ?? '',
    notes: fitter?.notes ?? '',
  });
  const [f, setF] = useState(blank);
  const [problems, setProblems] = useState<Partial<Record<keyof FitterForm, string>>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open || fitter) return;
    let live = true;
    void api('GET', '/api/fitters/next-code').then((r) => {
      if (live && r.status === 200)
        setF((x) => (x.code === '' ? { ...x, code: (r.body as { code: string }).code } : x));
    });
    return () => {
      live = false;
    };
  }, [api, open, fitter]);
  // Changing a field clears its problem; the others stay until the next save.
  const set = (k: keyof FitterForm, v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setProblems((p) => (p[k] ? { ...p, [k]: undefined } : p));
  };

  const submit = async () => {
    const wrong: typeof problems = {};
    if (!fitter && f.code.trim() === '') wrong.code = t('fitters.problems.code');
    if (f.name.trim() === '') wrong.name = t('fitters.problems.name');
    setProblems(wrong);
    if (Object.values(wrong).some(Boolean)) return;
    const body = {
      name: f.name,
      phones: f.phones
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
      notes: f.notes,
    };
    setBusy(true);
    const r = fitter
      ? await api('PATCH', `/api/fitters/${encodeURIComponent(fitter.id)}`, {
          ...body,
          rowVersion: fitter.rowVersion,
        })
      : await api('POST', '/api/fitters', { ...body, code: f.code });
    setBusy(false);
    if (r.status === 200 || r.status === 201) {
      const name = f.name.trim();
      setF(blank());
      setProblems({});
      return onDone(r.status === 201 ? (r.body as { id: string }).id : (fitter?.id ?? null), name);
    }
    const text = fitterRefusal(t, r.body);
    // A taken code shows at the code field; the rest in a toast.
    if ((r.body as { error?: string } | null)?.error === 'code_taken') setProblems({ code: text });
    else notify.problem(text);
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setProblems({});
        onOpenChange(o);
      }}
      title={fitter ? t('fitters.details') : t('fitters.add')}
      actionLabel={fitter ? t('fitters.save') : t('fitters.create')}
      actionIcon={fitter ? Save : Plus}
      cancelLabel={t('fitters.cancel')}
      busy={busy}
      onSubmit={() => void submit()}
      errors={problems}
    >
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        {!fitter && (
          <TextInput
            label={t('fitters.fields.code')}
            error={problems.code}
            value={f.code}
            onChange={(e) => set('code', e.target.value)}
          />
        )}
        <TextInput
          label={t('fitters.fields.name')}
          error={problems.name}
          value={f.name}
          onChange={(e) => set('name', e.target.value)}
        />
        <TextInput
          label={t('fitters.fields.phones')}
          hint={t('fitters.fields.phonesHint')}
          value={f.phones}
          onChange={(e) => set('phones', e.target.value)}
        />
        <TextInput
          label={t('fitters.fields.notes')}
          value={f.notes}
          onChange={(e) => set('notes', e.target.value)}
        />
      </div>
    </FormDialog>
  );
}

const KIND_KEYS: Record<string, string> = {
  sale: 'fitters.ledger.sale',
  sales_void: 'fitters.ledger.sales_void',
  sale_correction: 'fitters.ledger.sale_correction',
  return_correction: 'fitters.ledger.return_correction',
  cash_movement: 'fitters.ledger.cash_movement',
  fitter_payback: 'fitters.ledger.fitter_payback',
};

/** A fitter's page: what the shop owes, what can be paid now, and the ledger (+ a bill's Labour Charges, − a payment). */
export function FitterScreen({ api, id }: { api: Api; id: string }) {
  const { t } = useTranslation();
  const { date } = useDates();
  const lookupsLoad = useFitterLookups(api);
  const lookups = lookupsLoad.data;
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(0);
  const load = useLoad<FitterDetail>(api, `/api/fitters/${encodeURIComponent(id)}`, version);
  const detail = load.data;

  const back = (
    <a
      href={href.fitters}
      className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
    >
      ← {t('fitters.title')}
    </a>
  );
  // Loading (W2-44 part C, D-153): only an unknown fitter is "not found"; meanwhile the facts' labels show with grey
  // values, and any other failure says so with Try again.
  if (isMissing(load.failure)) return <PageHeader eyebrow={back} title={t('fitters.notFound')} />;
  const state = loadState(load, lookupsLoad);
  if (state.failure || detail === null || lookups === null)
    return (
      <RecordWait
        state={state}
        eyebrow={back}
        kind={t('fitters.one')}
        what={t('fitters.what')}
        labels={[
          t('fitters.fields.code'),
          t('fitters.fields.phones'),
          t('fitters.payableNow'),
          t('fitters.waitingLabel'),
        ]}
      />
    );
  const m = lookups.money;
  const f = detail.fitter;
  return (
    <>
      <PageHeader
        eyebrow={back}
        title={f.name}
        // A charge taken off after they were paid (W2-50): the balance turns round, and the fitter owes the shop.
        help={
          detail.balance < 0
            ? t('fitters.owesShop', { amount: formatMoney(-detail.balance, m) })
            : t('fitters.owes', { amount: formatMoney(detail.balance, m) })
        }
        actions={
          <Button variant="outline" icon={Pencil} onClick={() => setEditing(true)}>
            {t('fitters.edit')}
          </Button>
        }
      />
      <FitterDialog
        key={`edit-${f.rowVersion}`}
        api={api}
        fitter={f}
        open={editing}
        onOpenChange={setEditing}
        onDone={(_, name) => {
          setEditing(false);
          notify.done(t('fitters.saved', { name }));
          setVersion((v) => v + 1);
        }}
      />
      <Panel className="flex flex-wrap gap-x-8 gap-y-2 p-3.5 text-sm">
        <Fact label={t('fitters.fields.code')}>
          <span className="font-mono">{f.code}</span>
        </Fact>
        <Fact label={t('fitters.fields.phones')}>{f.phones.join(', ') || '—'}</Fact>
        <Fact label={t('fitters.payableNow')}>{formatMoney(f.payableNow, m)}</Fact>
        <Fact label={t('fitters.waitingLabel')}>{formatMoney(f.waiting, m)}</Fact>
        {f.status === 'inactive' && <StatusChip tone="neutral">{t('fitters.inactive')}</StatusChip>}
        {f.notes && <Fact label={t('fitters.fields.notes')}>{f.notes}</Fact>}
      </Panel>
      <TableBox>
        <TableBoxTop className="pt-3">
          <h2 className="m-0 font-display text-lg font-semibold">{t('fitters.ledger.title')}</h2>
        </TableBoxTop>
        {detail.ledger.length === 0 ? (
          <p className="m-0 px-3.5 pb-3.5 text-muted-foreground">{t('fitters.ledger.empty')}</p>
        ) : (
          <Table aria-label={t('fitters.ledger.title')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('fitters.ledger.date')}</TableHead>
                <TableHead>{t('fitters.ledger.document')}</TableHead>
                <TableHead className="text-end">{t('fitters.ledger.amount')}</TableHead>
                <TableHead className="text-end">{t('fitters.ledger.balance')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.ledger.map((e, n) => (
                <TableRow key={n}>
                  <TableCell>{date(e.entryDate)}</TableCell>
                  <TableCell>
                    {t(KIND_KEYS[e.kind] ?? 'fitters.ledger.other')}{' '}
                    {e.kind === 'sale' ? (
                      <a href={href.bill(e.number)} className="font-mono underline-offset-4 hover:underline">
                        {e.number}
                      </a>
                    ) : (
                      <span className="font-mono">{e.number}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">{formatMoney(e.amount, m)}</TableCell>
                  <TableCell className="text-end tabular-nums">{formatMoney(e.balance, m)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableBox>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span>
      <span className={FIELD_LABEL}>{label}</span> {children}
    </span>
  );
}
