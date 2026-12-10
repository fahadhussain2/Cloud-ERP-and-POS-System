import type { FitterLookups, SalesSettings } from '@erp/contracts';
import { PageHeader, Panel } from '@erp/ui';
import { Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyText, moneyValue } from '../catalog/data';
import { Button, notify, TextInput } from '../ui';
import { fitterRefusal, useFitterLookups } from './data';

// Settings › Sales settings (W2-39, D-149, answer 5; mockup F9), built like Stock settings: the most Labour Charges one
// line takes without a manager's PIN at the counter; 0 = never ask. The owner only (`admin.settings`); counters use it
// from their next sync. Later counter rules can join this screen.

export function SalesSettingsScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const lookups = useFitterLookups(api);
  const [settings, setSettings] = useState<SalesSettings | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void api('GET', '/api/settings/sales').then(
      (r) => live && r.status === 200 && setSettings(r.body as SalesSettings),
    );
    return () => {
      live = false;
    };
  }, [api, version]);
  if (lookups === null || settings === null)
    return <p className="text-muted-foreground">{t('app.loading')}</p>;
  return (
    <SettingsForm
      key={version}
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
  const [busy, setBusy] = useState(false);
  const value = moneyValue(limit, money.minorUnits);
  const valid = typeof value === 'number' && value >= 0;
  const save = async () => {
    if (!valid) return;
    setBusy(true);
    const res = await api('PUT', '/api/settings/sales', { labourApprovalLimit: value });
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
          error={valid ? undefined : t('salesSettings.problems.amount')}
          inputMode="decimal"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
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
