import { Alert, AlertDescription } from '@erp/ui';
import { Check, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { Button, LoadingNote, Skeleton, TextInput, useShown } from '../ui';
import { CardScreen } from './CardScreen';

// The AI connector's connect page (AIC-1 plan §2, D-133): an AI app (ChatGPT, Claude) sent the person here from our
// /oauth/authorize. They sign in with the back-office shop code, username and password, see what the app may do (read
// only), and allow or cancel. The request's parameters come in the address; the API checks them all again. It needs no
// back-office session and never makes one.

const SHOP_KEY = 'erp.shopCode';

const remembered = () => {
  try {
    return localStorage.getItem(SHOP_KEY) ?? '';
  } catch {
    return '';
  }
};

type Client = { clientName: string; clientHost: string };

export function ConnectScreen({ api, params }: { api: Api; params: URLSearchParams }) {
  const { t } = useTranslation();
  const [client, setClient] = useState<Client | null | undefined>(undefined);
  const [tenantCode, setTenantCode] = useState(remembered);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const query = params.toString();
  const grey = useShown(client === undefined);

  useEffect(() => {
    let live = true;
    void api('GET', `/api/ai/authorize-check?${query}`).then((r) => {
      if (live) setClient(r.status === 200 ? (r.body as Client) : null);
    });
    return () => {
      live = false;
    };
  }, [api, query]);

  const send = async (decision: 'allow' | 'deny') => {
    setBusy(true);
    setError(null);
    const r = await api('POST', '/api/ai/connect', {
      clientId: params.get('client_id') ?? '',
      redirectUri: params.get('redirect_uri') ?? '',
      state: params.get('state'),
      codeChallenge: params.get('code_challenge') ?? '',
      codeChallengeMethod: params.get('code_challenge_method') ?? '',
      resource: params.get('resource'),
      scope: params.get('scope'),
      decision,
      ...(decision === 'allow' ? { tenantCode, username, password } : {}),
    });
    setPassword('');
    if (r.status === 200) {
      try {
        if (decision === 'allow') localStorage.setItem(SHOP_KEY, tenantCode.trim().toLowerCase());
      } catch {
        // Not remembered: the next sign-in asks again.
      }
      window.location.assign((r.body as { redirect: string }).redirect);
      return;
    }
    setBusy(false);
    const code = (r.body as { error?: string } | null)?.error;
    setError(
      r.status === 429
        ? t('login.limited')
        : code === 'ai_off'
          ? t('connect.off')
          : code === 'forbidden'
            ? t('connect.notAllowed')
            : code === 'password_change_required'
              ? t('connect.passwordChange')
              : r.status === 401
                ? t('login.failed')
                : t('connect.invalid'),
    );
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send('allow');
  };

  // Loading (W2-44 part C, D-153): grey lines from 250 ms while the request is checked, never a "Loading…" text.
  if (client === undefined)
    return (
      <CardScreen title={t('connect.title')}>
        <div aria-busy="true" className="flex flex-col gap-3">
          {grey && (
            <>
              <LoadingNote />
              <Skeleton className="w-3/4" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </>
          )}
        </div>
      </CardScreen>
    );
  if (client === null)
    return (
      <CardScreen title={t('connect.title')}>
        <Alert variant="destructive">
          <AlertDescription>{t('connect.invalid')}</AlertDescription>
        </Alert>
      </CardScreen>
    );

  return (
    <CardScreen
      title={t('connect.title')}
      help={t('connect.help', { app: client.clientName, host: client.clientHost })}
    >
      <ul className="m-0 flex list-disc flex-col gap-1 ps-5 text-sm">
        <li>{t('connect.mayRead')}</li>
        <li>{t('connect.asYou')}</li>
        <li>{t('connect.noChanges')}</li>
        <li>{t('connect.endAnyTime')}</li>
      </ul>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <TextInput
          label={t('login.shopCode')}
          value={tenantCode}
          onChange={(e) => setTenantCode(e.target.value)}
          autoComplete="organization"
          required
        />
        <TextInput
          label={t('login.username')}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          required
        />
        <TextInput
          label={t('login.password')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
          error={error ?? undefined}
        />
        <div className="flex gap-2">
          <Button type="submit" icon={Check} className="flex-1" disabled={busy}>
            {busy ? t('login.busy') : t('connect.allow', { app: client.clientName })}
          </Button>
          <Button type="button" variant="outline" icon={X} disabled={busy} onClick={() => void send('deny')}>
            {t('connect.cancel')}
          </Button>
        </div>
      </form>
    </CardScreen>
  );
}
