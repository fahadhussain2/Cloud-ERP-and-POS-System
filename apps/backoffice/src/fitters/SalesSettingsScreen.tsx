import type { FitterLookups, SalesSettings } from '@erp/contracts';
import { PageHeader, Panel } from '@erp/ui';
import { Save } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyText, moneyValue } from '../catalog/data';
import { Button, FormWait, loadState, notify, TextInput, useLoad } from '../ui';
import { fitterRefusal, useFitterLookups } from './data';

// Settings › Sales settings (W2-39, D-149, answer 5; mockup F9), built like Stock settings: the most Labour Charges one
// line takes without a manager's PIN at the counter; 0 = never ask. The owner only (`admin.settings`); counters use it
// from their next sync. Later counter rules can join this screen. W2-50 (D-159): how old a bill may be to be corrected in
// the back office (90 days at first, owner); 0 = only today's bills.

export function SalesSettingsScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const lookupsLoad = useFitterLookups(api);
  const [version, setVersion] = useState(0);
  const load = useLoad<SalesSettings>(api, '/api/settings/sales', version);
  const lookups = lookupsLoad.data;
  const settings = load.data;
  // Loading (W2-44 part C, D-153): the title at once, the form's label with a grey value, or a failure with Try again.
  const state = loadState(lookupsLoad, load);
  if (state.failure || lookups === null || settings === null)
    return (
      <>
        <PageHeader title={t('salesSettings.title')} help={t('salesSettings.help')} />
        <FormWait
          state={state}
          what={t('salesSettings.title')}
          labels={[t('salesSettings.labourLimit'), t('salesSettings.correctionDays')]}
        />
      </>
    );
  return (
    <SettingsForm
      // A new form for each saved value: the last one stays while the next is read.
      key={`${settings.labourApprovalLimit} ${settings.correctionWindowDays ?? ''}`}
      api={api}
      money={lookups.money}
      settings={settings}
      onSaved={() => setVersion((v) => v + 1)}
    />
  );
}

function SettingsForm({
  api,
  money,
  settings,
  onSaved,
}: {
  api: Api;
  money: FitterLookups['money'];
  settings: SalesSettings;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(moneyText(settings.labourApprovalLimit, money.minorUnits));
  const [days, setDays] = useState(String(settings.correctionWindowDays ?? 90));
  const [busy, setBusy] = useState(false);
  const value = moneyValue(limit, money.minorUnits);
  const validLimit = typeof value === 'number' && value >= 0;
  const daysValue = /^\d{1,4}$/.test(days.trim()) ? Number(days.trim()) : null;
  const validDays = daysValue !== null && daysValue <= 3650;
  const valid = validLimit && validDays;
  const save = async () => {
    if (!valid) return;
    setBusy(true);
    const res = await api('PUT', '/api/settings/sales', {
      labourApprovalLimit: value,
      correctionWindowDays: daysValue,
    });
    setBusy(false);
    if (res.status !== 200) return notify.problem(fitterRefusal(t, res.body));
    notify.done(t('salesSettings.saved'));
    onSaved();
  };
  return (
    <>
      <PageHeader title={t('salesSettings.title')} help={t('salesSettings.help')} />
      <Panel className="flex flex-col gap-1.5 p-3.5">
        <TextInput
          label={t('salesSettings.labourLimit')}
          hint={t('salesSettings.labourLimitHelp')}
          error={validLimit ? undefined : t('salesSettings.problems.amount')}
          inputMode="decimal"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          wrapperClassName="w-full max-w-72"
        />
        <TextInput
          label={t('salesSettings.correctionDays')}
          hint={t('salesSettings.correctionDaysHelp')}
          error={validDays ? undefined : t('salesSettings.problems.days')}
          inputMode="numeric"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          wrapperClassName="w-full max-w-72"
        />
      </Panel>
      <div>
        <Button icon={Save} onClick={() => void save()} disabled={!valid || busy}>
          {t('salesSettings.save')}
        </Button>
      </div>
    </>
  );
}
