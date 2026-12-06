import {
  Alert,
  AlertDescription,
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
import { Copy, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { Button, Checkbox, ConfirmDialog, notify, useDates } from '../ui';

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
  const [settings, setSettings] = useState<Settings | null>(null);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [ending, setEnding] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    void api('GET', '/api/ai/connections').then((r) => {
      if (!live) return;
      if (r.status === 200) setConnections((r.body as { connections: Connection[] }).connections);
      else setFailed(true);
    });
    if (owner)
      void api('GET', '/api/ai/settings').then(
        (r) => live && r.status === 200 && setSettings(r.body as Settings),
      );
    return () => {
      live = false;
    };
  }, [api, owner, version]);

  const address = settings?.mcpUrl ?? `${window.location.origin}/mcp`;

  const toggle = async (enabled: boolean) => {
    const r = await api('PUT', '/api/ai/settings', { enabled });
    if (r.status !== 200) return notify.problem(t('ai.notSaved'));
    setSettings(r.body as Settings);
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

  if (failed)
    return (
      <Alert variant="destructive">
        <AlertDescription>{t('ai.refused')}</AlertDescription>
      </Alert>
    );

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
      <Panel>
        {connections === null ? (
          <p className="text-muted-foreground">{t('app.loading')}</p>
        ) : connections.length === 0 ? (
          <p className="m-0 text-muted-foreground">{t('ai.none')}</p>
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
        )}
      </Panel>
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
