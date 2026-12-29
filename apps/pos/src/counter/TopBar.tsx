import { cn } from '@erp/ui';
import { Lock, Moon, RefreshCw, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { OfflineLevel } from '../sync/offline';
import type { Theme } from '../theme';
import { keepKeys } from './keep-keys';

export interface Connection {
  /** null until the first pull or push has answered. */
  state: 'online' | 'offline' | 'refused' | null;
  offlineSince: Date | null;
}

/** The letters on the shop's tile: the first letters of its name's first two words. */
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join('')
    .toLocaleUpperCase();

const pill = 'inline-flex h-8 items-center gap-[7px] rounded-full border px-3 text-[13px] whitespace-nowrap';
const dot = <span className="size-2 rounded-full bg-current" aria-hidden />;

/**
 * Always on screen, edge to edge along the top (POS spec §7, POS-14, W2-59): the shop and this counter, the real state
 * of the connection and of the unsynced bills, light or dark, who is selling, and the lock.
 */
export function TopBar({
  shopName,
  deviceCode,
  isDesk = false,
  quiet = false,
  connection,
  outboxCount,
  lastSyncAt,
  userName,
  timeZone,
  attention,
  offline,
  onOpenHealth,
  theme,
  onTheme,
  onLock,
}: {
  shopName: string | null;
  deviceCode: string | null;
  /** A cash desk says so under the shop's name (W2-66). */
  isDesk?: boolean;
  /** On the lock screen (W2-67): its background shows through, and nobody is named. The warnings stay. */
  quiet?: boolean;
  connection: Connection;
  outboxCount: number;
  lastSyncAt: string | null;
  userName: string | null;
  timeZone: string | undefined;
  /** Bills the server refused. */
  attention: number;
  /** The offline warning (SYN-06): its level and the hours since the last contact. Selling is never blocked. */
  offline: { level: OfflineLevel; hours: number };
  onOpenHealth: () => void;
  /** The theme on screen, and what a press on its switch asks for; null while nobody is selling (W2-70). */
  theme: Theme;
  onTheme: ((theme: Theme) => void) | null;
  /** null while nobody is selling. */
  onLock: (() => void) | null;
}) {
  const { t, i18n } = useTranslation();
  const time = (d: Date) =>
    new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).format(
      d,
    );
  const name = shopName ?? t('app.title');

  return (
    <header
      className={cn(
        'status-bar border-b',
        quiet ? 'relative z-10 border-transparent' : 'border-line bg-surface',
      )}
    >
      <div className="flex h-[53px] items-center gap-3 px-4">
        <span
          aria-hidden
          className="grid size-[38px] flex-none place-items-center rounded-[10px] bg-[linear-gradient(135deg,#dd6428,#c24e1a_60%)] text-base font-bold text-white"
        >
          {initials(name)}
        </span>
        <div className="me-auto grid min-w-0 grid-cols-[auto_auto] items-center justify-start gap-x-[9px] whitespace-nowrap">
          <span className="truncate text-lg leading-[22px] font-bold tracking-[-0.01em]">{name}</span>
          {deviceCode ? (
            <span
              title={t('status.thisCounter')}
              className="device-code rounded-md border border-tag-line bg-tag px-[7px] font-mono text-xs leading-[18px] font-semibold text-tag-ink"
            >
              {deviceCode}
            </span>
          ) : (
            <span />
          )}
          <span className="col-span-full text-xs leading-4 text-muted-foreground">
            {t(isDesk ? 'desk.title' : 'app.tagline')}
          </span>
        </div>
        {connection.state === 'online' && (
          <span className={cn(pill, 'online border-ok-line bg-ok-soft font-semibold text-ok')}>
            {dot}
            {t('status.online')}
          </span>
        )}
        {connection.state === 'offline' && connection.offlineSince && (
          <span className={cn(pill, 'offline border-transparent bg-bad-soft font-semibold text-bad')}>
            {dot}
            {t('status.offlineSince', { time: time(connection.offlineSince) })}
          </span>
        )}
        {connection.state === 'refused' && (
          <span className={cn(pill, 'border-transparent bg-bad-soft font-semibold text-bad')}>
            {t('status.refused')}
          </span>
        )}
        {/* The sync figures open the counter's health page (POS spec §14), like Alt+S. */}
        <button
          type="button"
          className="sync-area flex cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-start"
          title={[
            t('status.waiting', { count: outboxCount }),
            lastSyncAt ? t('status.lastSync', { time: time(new Date(lastSyncAt)) }) : t('status.neverSynced'),
            t('status.openHealth'),
          ].join(' · ')}
          aria-label={t('status.openHealth')}
          onClick={onOpenHealth}
        >
          {attention > 0 && (
            <span className={cn(pill, 'attention border-transparent bg-bad-soft font-semibold text-bad')}>
              {t('status.attention', { count: attention })}
            </span>
          )}
          <span
            className={cn(
              pill,
              'waiting font-medium',
              outboxCount > 0 ? 'border-warn-line bg-warn-soft text-warn-ink' : 'border-line bg-surface-2',
            )}
          >
            <RefreshCw className="size-[15px] opacity-70" aria-hidden />
            <span>{t('status.pending', { count: outboxCount })}</span>
            <span className="size-1 rounded-full bg-faint" aria-hidden />
            {lastSyncAt ? (
              <time dateTime={lastSyncAt} className="tabular-nums opacity-80">
                {time(new Date(lastSyncAt))}
              </time>
            ) : (
              <span className="opacity-80">{t('status.neverSynced')}</span>
            )}
          </span>
        </button>
        {onTheme && <ThemeSwitch theme={theme} onTheme={onTheme} />}
        {!quiet && (
          <>
            <span className="h-6 w-px bg-line" aria-hidden />
            <span className={cn(pill, 'user h-9 border-line bg-surface-2 ps-1 font-semibold')}>
              <span
                aria-hidden
                className="grid size-7 place-items-center rounded-full bg-ink text-[12.5px] text-surface"
              >
                {userName ? initials(userName).slice(0, 1) : <Lock className="size-3.5" />}
              </span>
              <span>{userName ?? t('status.locked')}</span>
            </span>
          </>
        )}
        {onLock && (
          <button
            type="button"
            aria-label={t('status.lock')}
            title={t('status.lock')}
            aria-keyshortcuts="Alt+L"
            onClick={onLock}
            className="grid size-[34px] cursor-pointer place-items-center rounded-[7px] text-muted-foreground hover:bg-surface-2 hover:text-ink"
          >
            <Lock className="size-[18px]" aria-hidden />
          </button>
        )}
      </div>
      {offline.level !== 'none' && (
        <p
          role="status"
          className={cn(
            'offline-warning m-0 px-4 py-2 text-[13.5px] font-semibold',
            offline.level === 'strong' ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn',
          )}
        >
          {offline.level === 'strong'
            ? t('status.offlineStrong', { days: Math.floor(offline.hours / 24) })
            : t('status.offlineWarning', { hours: Math.floor(offline.hours) })}
        </p>
      )}
    </header>
  );
}

/**
 * Light or dark, for this counter (W2-70, D-178): a sun and a moon, the lit one is on, and one press changes to the
 * other. For the mouse only (the owner's answer), so the keys stay where they are.
 */
function ThemeSwitch({ theme, onTheme }: { theme: Theme; onTheme: (theme: Theme) => void }) {
  const { t } = useTranslation();
  const dark = theme === 'dark';
  const half = 'grid h-7 w-8 place-items-center rounded-full';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={t('status.darkTheme')}
      title={t('status.themeHelp')}
      data-slot="theme"
      {...keepKeys}
      onClick={() => onTheme(dark ? 'light' : 'dark')}
      className="flex h-9 flex-none cursor-pointer items-center gap-0.5 rounded-full border border-line bg-surface-2 p-[3px] text-muted-foreground hover:border-muted-foreground"
    >
      <span className={cn(half, !dark && 'bg-surface text-primary')}>
        <Sun className="size-[17px]" aria-hidden />
      </span>
      <span className={cn(half, dark && 'bg-box text-ink')}>
        <Moon className="size-4" aria-hidden />
      </span>
    </button>
  );
}
