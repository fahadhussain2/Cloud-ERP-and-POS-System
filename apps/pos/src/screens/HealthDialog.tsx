import { cn } from '@erp/ui';
import { AlertTriangle, Check, Clock3 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { CounterHealth } from '../counter';
import type { Connection } from '../counter/TopBar';
import type { QuarantinedRow } from '../db/outbox';
import { ManagerPin, useManagerPin } from '../popup/ManagerPin';
import { BarButton, Popup } from '../popup/Popup';
import type { DiagnosticsResult } from '../sync/diagnostics';
import type { ApproverResult } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';

// Counter health (POS spec §14, PLT-09, owner answer 4 to W1-07; its look W2-66, D-174): anyone may look, offline too.
// First whether every bill has reached the server, then four checks; the technical figures are for support. *Try again*
// on a refused bill and *Send diagnostics* take a manager and their own PIN (admin.devices) on one screen.

/** Over 5 minutes, the clock is flagged (architecture §4.4). */
const SKEW_LIMIT_MS = 5 * 60_000;

export type RetryAttempt = (
  row: QuarantinedRow,
  manager: StaffUser,
  pin: string,
) => Promise<{ result: ApproverResult; failures: number }>;

/** *Send diagnostics* (PLT-12, owner answer 6 to W1-20): a manager's own PIN, then the log goes to support. */
export type SendAttempt = (
  manager: StaffUser,
  pin: string,
) => Promise<{ result: ApproverResult; failures: number; sent: DiagnosticsResult | null }>;

const STATES = {
  ok: { icon: Check, box: 'bg-ok-soft', title: 'text-ok', badge: 'bg-ok' },
  warn: { icon: Clock3, box: 'bg-warn-soft', title: 'text-warn-ink', badge: 'bg-warn' },
  bad: { icon: AlertTriangle, box: 'bg-bad-soft', title: 'text-bad', badge: 'bg-bad' },
};

export function HealthDialog({
  health,
  attention,
  live,
  connection,
  deviceCode,
  managers,
  locale,
  timeZone,
  onRetry,
  onSend,
  onClose,
}: {
  health: CounterHealth | null;
  attention: QuarantinedRow[];
  /** The SSE nudge is connected (sync spec §8). */
  live: boolean;
  connection: Connection['state'];
  deviceCode: string | null;
  /** Who may say *Try again* (`pinManagers`, W2-22): only they are offered. */
  managers: () => Promise<StaffUser[]>;
  locale: string;
  timeZone: string;
  onRetry: RetryAttempt;
  onSend: SendAttempt;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  /** What a manager's PIN is asked for: a refused bill, or the diagnostics. */
  const [asking, setAsking] = useState<QuarantinedRow | 'send' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const ask = (what: QuarantinedRow | 'send') => {
    setDone(null);
    setAsking(what);
  };
  const finish = (text: string) => {
    setDone(text);
    setAsking(null);
  };

  if (asking === 'send')
    return (
      <PinStep
        title={t('health.diagnostics.title')}
        help={t('health.diagnostics.help')}
        action={t('health.diagnostics.go')}
        managers={managers}
        onBack={() => setAsking(null)}
        onPin={async (manager, pin) => {
          const r = await onSend(manager, pin);
          if (r.result !== 'approved') return r;
          if (r.sent !== 'sent') return { ...r, problem: t(`health.diagnostics.${r.sent ?? 'failed'}`) };
          finish(t('health.diagnostics.sent'));
          return r;
        }}
      />
    );
  if (asking !== null)
    return (
      <PinStep
        title={t('health.tryAgain')}
        help={t('health.tryAgainHelp', { number: asking.number })}
        action={t('health.tryAgain')}
        managers={managers}
        onBack={() => setAsking(null)}
        onPin={async (manager, pin) => {
          const r = await onRetry(asking, manager, pin);
          if (r.result === 'approved') finish(t('health.retried', { number: asking.number }));
          return r;
        }}
      />
    );

  return (
    <Popup
      title={t('health.title')}
      aside={
        deviceCode !== null && (
          <span className="rounded-lg border border-tag-line bg-tag px-2 font-mono text-sm leading-6 font-semibold text-tag-ink">
            {deviceCode}
          </span>
        )
      }
      width={560}
      lead={
        <BarButton className="me-auto" onClick={() => ask('send')}>
          {t('health.diagnostics.send')}
        </BarButton>
      }
      summary={
        done !== null && (
          <span role="status" className="text-sm font-medium text-ok">
            {done}
          </span>
        )
      }
      actionLabel={t('health.close')}
      onClose={onClose}
      onSubmit={onClose}
    >
      {health && (
        <Health
          health={health}
          attention={attention}
          live={live}
          connection={connection}
          locale={locale}
          timeZone={timeZone}
          onTryAgain={ask}
        />
      )}
    </Popup>
  );
}

/** The state of this counter, as read when the pop-up opened. */
function Health({
  health,
  attention,
  live,
  connection,
  locale,
  timeZone,
  onTryAgain,
}: {
  health: CounterHealth;
  attention: QuarantinedRow[];
  live: boolean;
  connection: Connection['state'];
  locale: string;
  timeZone: string;
  onTryAgain: (row: QuarantinedRow) => void;
}) {
  const { t } = useTranslation();
  const when = (iso: string | null) =>
    iso === null
      ? t('health.never')
      : new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(
          new Date(iso),
        );
  const megabytes = (bytes: number) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 }).format(
      bytes / 1_000_000,
    );

  const offline = connection === 'offline';
  const refused = attention.length;
  // The refused bills are in the outbox too (sync spec §6.2): here only the ones on their way.
  const waiting = Math.max(0, health.outboxCount - refused);
  const state =
    refused > 0
      ? {
          look: STATES.bad,
          title: t('health.state.refused', { count: refused }),
          text: [
            t('health.state.refusedHelp'),
            waiting > 0 && t('health.state.alsoWaiting', { count: waiting }),
          ]
            .filter(Boolean)
            .join(' '),
        }
      : waiting > 0
        ? {
            look: STATES.warn,
            title: t('health.state.waiting', { count: waiting }),
            text: t(offline ? 'health.state.waitingOffline' : 'health.state.waitingHelp', {
              at: when(health.oldestUnsyncedAt),
            }),
          }
        : { look: STATES.ok, title: t('health.state.allSent'), text: t('health.state.allSentHelp') };
  const Icon = state.look.icon;

  const skew = health.serverOffsetMs;
  const wrongClock = skew !== null && Math.abs(skew) > SKEW_LIMIT_MS;
  const row = (name: string, ok: boolean, value: ReactNode) => {
    const Mark = ok ? Check : AlertTriangle;
    return (
      <li
        data-ok={ok}
        className="flex h-11 items-center gap-3 border-b border-hair px-4 text-[15px] last:border-b-0"
      >
        <Mark
          aria-hidden
          strokeWidth={2.6}
          className={cn(
            'size-[22px] flex-none rounded-full p-1',
            ok ? 'bg-ok-soft text-ok' : 'bg-warn-soft text-warn',
          )}
        />
        <span>{name}</span>
        <b className={cn('ms-auto font-medium tabular-nums', !ok && 'text-warn')}>{value}</b>
      </li>
    );
  };
  const list = 'm-0 list-none overflow-hidden rounded-xl border border-line p-0';

  return (
    <>
      <div role="status" className={cn('flex items-center gap-3.5 rounded-xl px-4 py-3.5', state.look.box)}>
        <span
          aria-hidden
          className={cn(
            'grid size-[42px] flex-none place-items-center rounded-full text-white',
            state.look.badge,
          )}
        >
          <Icon className="size-6" strokeWidth={2.2} />
        </span>
        <span className="min-w-0">
          <strong className={cn('block text-[17px] leading-[1.3] font-semibold', state.look.title)}>
            {state.title}
          </strong>
          <span className="mt-0.5 block text-sm">{state.text}</span>
        </span>
      </div>
      {refused > 0 && (
        // As many as fit beside the checks on the shop's screens; the rest scroll.
        <ul className={cn(list, 'max-h-[158px] overflow-y-auto')}>
          {attention.map((b) => (
            <li
              key={b.id}
              className="flex h-[52px] items-center gap-3 border-b border-hair ps-4 pe-2.5 last:border-b-0"
            >
              <strong className="flex-none font-mono text-sm font-semibold">{b.number}</strong>
              <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-[1.25] text-muted-foreground">
                {t(`health.error.${b.error}`, { defaultValue: t('health.error.rejected') })}
              </span>
              <BarButton className="h-9 px-3.5 text-sm" onClick={() => onTryAgain(b)}>
                {t('health.tryAgain')}
              </BarButton>
            </li>
          ))}
        </ul>
      )}
      <ul className={list}>
        {row(
          t('health.check.internet'),
          connection === 'online',
          offline
            ? t('health.offline')
            : connection === 'online'
              ? t('health.online')
              : t(connection === null ? 'health.unknown' : 'health.refusing'),
        )}
        {row(
          t('health.check.lastContact'),
          !offline && health.lastContactAt !== null,
          when(health.lastContactAt),
        )}
        {row(
          t('health.check.clock'),
          skew !== null && !wrongClock,
          skew === null
            ? t('health.unknown')
            : wrongClock
              ? t('health.clockBad', { minutes: Math.abs(Math.round(skew / 60_000)) })
              : t('health.clockOk'),
        )}
        {row(
          t('health.check.storage'),
          health.storagePersisted === true,
          t(
            health.storagePersisted === null
              ? 'health.unknown'
              : health.storagePersisted
                ? 'health.persisted'
                : 'health.notPersisted',
          ),
        )}
      </ul>
      <div data-testid="health-support" className="text-[13px] leading-[1.55] text-muted-foreground">
        <strong className="text-[11.5px] font-semibold tracking-[0.06em] uppercase">
          {t('health.support')}
        </strong>
        {[
          [
            t('health.build', { app: health.appVersion, schema: health.schemaVersion }),
            health.storageUsage !== null &&
              health.storageQuota !== null &&
              t('health.used', {
                used: megabytes(health.storageUsage),
                quota: megabytes(health.storageQuota),
              }),
          ],
          [
            t('health.lastPull', { at: when(health.lastPullAt) }),
            t('health.lastPush', { at: when(health.lastPushAt) }),
          ],
          [t(live ? 'health.sseOn' : 'health.sseOff'), t('health.events', { count: health.eventsWaiting })],
        ].map((line, i) => (
          <p key={i} className="m-0">
            {line.filter(Boolean).join(' · ')}
          </p>
        ))}
      </div>
    </>
  );
}

/** The manager and their PIN; `problem` is what went wrong after the PIN was right. */
function PinStep({
  title,
  help,
  action,
  managers,
  onBack,
  onPin,
}: {
  title: string;
  help: string;
  action: string;
  managers: () => Promise<StaffUser[]>;
  onBack: () => void;
  onPin: (
    manager: StaffUser,
    pin: string,
  ) => Promise<{ result: ApproverResult; failures: number; problem?: string }>;
}) {
  const { t } = useTranslation();
  const asked = useManagerPin(managers);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy || asked.toMissing()) return;
    setBusy(true);
    const r = await onPin(asked.who!, asked.pin);
    setBusy(false);
    asked.answer(r);
    if (r.problem) asked.setProblem(r.problem);
  };
  return (
    <Popup
      title={title}
      description={help}
      width={560}
      cancelLabel={t('dialog.back')}
      actionLabel={action}
      off={!asked.ready}
      busy={busy}
      onClose={onBack}
      onSubmit={() => void submit()}
    >
      <ManagerPin state={asked} nobody={t('health.nobody')} />
    </Popup>
  );
}
