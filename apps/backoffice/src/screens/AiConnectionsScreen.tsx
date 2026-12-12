import { PageHeader, Panel, StatusChip } from '@erp/ui';
import { Copy, Unplug } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  ListLoad,
  loadState,
  notify,
  Skeleton,
  Table,
  TableBody,
  TableBox,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useDates,
  useLoad,
} from '../ui';

// AI connections (AIC-1 plan §6; AIC-04, AIC-05; D-134): the address to add to ChatGPT or Claude, the owner's switch
// for the whole shop, and the connections: your own, or everyone's for the owner, each one ended here at once.

interface Connection {
  id: string;
  clientName: string;
  clientHost: string;
  username: string;
  fullName: string;
  createdAt: string;
  lastUsedAt: string;
  endedAt: string | null;
  endReason: string | null;
  active: boolean;
}

interface Settings {
  enabled: boolean;
  mcpUrl: string;
}

export function AiConnectionsScreen({ api, permissions }: { api: Api; permissions: readonly string[] }) {
  const { dateTime } = useDates();
  const when = (at: string | null) => (at === null ? '' : dateTime(at));
  const { t } = useTranslation();
  const owner = permissions.includes('admin.settings');
  const [ending, setEnding] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  // Loading (W2-44 part C, D-153): the page at once; the connections grey until they are in, dimmed while they load
  // again after one ends, and a failure with Try again.
  const connectionsLoad = useLoad<{ connections: Connection[] }>(api, '/api/ai/connections', version);
  const connections = connectionsLoad.data?.connections ?? null;
  const settingsLoad = useLoad<Settings>(api, owner ? '/api/ai/settings' : null);
  // The switch shows what the server answered to the owner's last change, else what it read.
  const [changed, setChanged] = useState<Settings | null>(null);
  const settings = changed ?? settingsLoad.data;
  const state = owner ? loadState(connectionsLoad, settingsLoad) : loadState(connectionsLoad);

  const address = settings?.mcpUrl ?? `${window.location.origin}/mcp`;

  const toggle = async (enabled: boolean) => {
    const r = await api('PUT', '/api/ai/settings', { enabled });
    if (r.status !== 200) return notify.problem(t('ai.notSaved'));
    setChanged(r.body as Settings);
    notify.done(enabled ? t('ai.turnedOn') : t('ai.turnedOff'));
  };

  const disconnect = async (c: Connection) => {
    setBusy(true);
    const r = await api('DELETE', `/api/ai/connections/${c.id}`);
    setBusy(false);
    setEnding(null);
    if (r.status !== 204) return notify.problem(t('ai.notSaved'));
    notify.done(t('ai.disconnected', { app: c.clientName }));
    setVersion((v) => v + 1);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      notify.done(t('ai.copied'));
    } catch {
      notify.problem(t('ai.notCopied'));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('ai.title')} help={t('ai.help')} />
      <Panel>
        <div className="flex flex-col gap-3">
          <p className="m-0">{t('ai.addressHelp')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded border border-line bg-bg px-2 py-1 text-sm" dir="ltr">
              {address}
            </code>
            <Button type="button" variant="outline" icon={Copy} onClick={() => void copy()}>
              {t('ai.copy')}
            </Button>
          </div>
          {owner && settings === null && !state.failure && state.grey && (
            <Skeleton className="h-5 w-72 max-w-full" />
          )}
          {owner && settings && (
            <Checkbox
              label={t('ai.enabled')}
              hint={t('ai.enabledHelp')}
              checked={settings.enabled}
              onCheckedChange={(v) => void toggle(v)}
            />
          )}
        </div>
      </Panel>
      <TableBox>
        <ListLoad state={state} what={t('ai.title')} columns={owner ? 6 : 5} rows={3}>
          {connections &&
            (connections.length === 0 ? (
              <p className="m-0 p-3.5 text-muted-foreground">{t('ai.none')}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('ai.columns.app')}</TableHead>
                    {owner && <TableHead>{t('ai.columns.person')}</TableHead>}
                    <TableHead>{t('ai.columns.connected')}</TableHead>
                    <TableHead>{t('ai.columns.lastUsed')}</TableHead>
                    <TableHead>{t('ai.columns.status')}</TableHead>
                    <TableHead>
                      <span className="sr-only">{t('ai.columns.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {connections.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        {c.clientName} <span className="text-muted-foreground">({c.clientHost})</span>
                      </TableCell>
                      {owner && <TableCell>{c.fullName}</TableCell>}
                      <TableCell>{when(c.createdAt)}</TableCell>
                      <TableCell>{when(c.lastUsedAt)}</TableCell>
                      <TableCell>
                        <StatusChip tone={c.active ? 'ok' : 'neutral'}>
                          {c.active ? t('ai.active') : t(`ai.ended.${c.endReason ?? 'expired'}`)}
                        </StatusChip>
                      </TableCell>
                      <TableCell className="text-end">
                        {c.active && (
                          <Button type="button" variant="outline" icon={Unplug} onClick={() => setEnding(c)}>
                            {t('ai.disconnect')}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ))}
        </ListLoad>
      </TableBox>
      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => !open && setEnding(null)}
        title={t('ai.confirmTitle', { app: ending?.clientName ?? '' })}
        actionLabel={t('ai.disconnect')}
        actionIcon={Unplug}
        tone="danger"
        busy={busy}
        onConfirm={() => ending && void disconnect(ending)}
      >
        <p className="m-0">{t('ai.confirmHelp')}</p>
      </ConfirmDialog>
    </div>
  );
}
