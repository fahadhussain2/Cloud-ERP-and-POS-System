import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Api, ApiResponse } from '../api';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import { notify, Toaster } from '../ui';
import { AiConnectionsScreen } from './AiConnectionsScreen';
import { ConnectScreen } from './ConnectScreen';

// The AI connector's two screens (AIC-1 plan §6; D-133, D-134) over a fake API: the connect page's sign-in, consent
// and refusals, and the AI connections screen's switch and disconnect.

const show = (ui: ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      {ui}
      <Toaster />
    </I18nextProvider>,
  );
afterEach(() => {
  cleanup();
  notify.clear();
  vi.restoreAllMocks();
});

function fakeApi(answers: Record<string, ApiResponse>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api: Api = (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]!}`;
    return Promise.resolve(answers[key] ?? { status: 404, body: null });
  };
  return { api, calls };
}

const PARAMS = new URLSearchParams({
  response_type: 'code',
  client_id: 'https://claude.ai/client.json',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  state: 's1',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  code_challenge_method: 'S256',
  resource: 'https://app.example.test/mcp',
  scope: 'erp.read',
});

describe('the connect page', () => {
  const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
  const fill = () => {
    fireEvent.change(field(en.login.shopCode), { target: { value: 'Delux' } });
    fireEvent.change(field(en.login.username), { target: { value: 'owner' } });
    fireEvent.change(field(en.login.password), { target: { value: 'secret secret' } });
  };

  it("names the AI app from the server, signs in, and goes back to the app's redirect", async () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    const { api, calls } = fakeApi({
      'GET /api/ai/authorize-check': { status: 200, body: { clientName: 'Claude', clientHost: 'claude.ai' } },
      'POST /api/ai/connect': {
        status: 200,
        body: { redirect: 'https://claude.ai/api/mcp/auth_callback?code=x' },
      },
    });
    show(<ConnectScreen api={api} params={PARAMS} />);
    await screen.findByRole('button', { name: en.connect.allow.replace('{{app}}', 'Claude') });
    expect(screen.getByText(en.connect.noChanges)).toBeDefined();
    fill();
    fireEvent.click(screen.getByRole('button', { name: en.connect.allow.replace('{{app}}', 'Claude') }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=x'),
    );
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({
      clientId: 'https://claude.ai/client.json',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      codeChallengeMethod: 'S256',
      tenantCode: 'Delux',
      username: 'owner',
      password: 'secret secret',
      decision: 'allow',
    });
  });

  it('cancels without sending the password', async () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    const { api, calls } = fakeApi({
      'GET /api/ai/authorize-check': {
        status: 200,
        body: { clientName: 'ChatGPT', clientHost: 'chatgpt.com' },
      },
      'POST /api/ai/connect': {
        status: 200,
        body: { redirect: 'https://chatgpt.com/cb?error=access_denied' },
      },
    });
    show(<ConnectScreen api={api} params={PARAMS} />);
    fireEvent.click(await screen.findByRole('button', { name: en.connect.cancel }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(calls.find((c) => c.method === 'POST')!.body).not.toHaveProperty('password');
  });

  it('says why a sign-in was refused: connector off, role not allowed', async () => {
    const answers: Record<string, ApiResponse> = {
      'GET /api/ai/authorize-check': { status: 200, body: { clientName: 'Claude', clientHost: 'claude.ai' } },
      'POST /api/ai/connect': { status: 403, body: { error: 'ai_off' } },
    };
    show(<ConnectScreen api={fakeApi(answers).api} params={PARAMS} />);
    await screen.findByRole('button', { name: en.connect.allow.replace('{{app}}', 'Claude') });
    fill();
    fireEvent.click(screen.getByRole('button', { name: en.connect.allow.replace('{{app}}', 'Claude') }));
    expect(await screen.findByText(en.connect.off)).toBeDefined();
    answers['POST /api/ai/connect'] = { status: 403, body: { error: 'forbidden', permission: 'ai.connect' } };
    fill();
    fireEvent.click(screen.getByRole('button', { name: en.connect.allow.replace('{{app}}', 'Claude') }));
    expect(await screen.findByText(en.connect.notAllowed)).toBeDefined();
  });

  it('shows a request the server refuses as invalid, with no form', async () => {
    const { api } = fakeApi({
      'GET /api/ai/authorize-check': { status: 400, body: { error: 'invalid_request' } },
    });
    show(<ConnectScreen api={api} params={PARAMS} />);
    expect(await screen.findByText(en.connect.invalid)).toBeDefined();
    expect(screen.queryByLabelText(en.login.password)).toBeNull();
  });
});

describe('the AI connections screen', () => {
  const CONNECTION = {
    id: '0196f000-0000-7000-8000-0000000000c1',
    clientName: 'Claude',
    clientHost: 'claude.ai',
    username: 'maria',
    fullName: 'Maria',
    createdAt: '2026-12-03T06:00:00.000Z',
    lastUsedAt: '2026-12-03T07:00:00.000Z',
    endedAt: null,
    endReason: null,
    active: true,
  };

  it('shows the owner the address and the switch, and turns it on', async () => {
    const { api, calls } = fakeApi({
      'GET /api/ai/connections': { status: 200, body: { connections: [] } },
      'GET /api/ai/settings': {
        status: 200,
        body: { enabled: false, mcpUrl: 'https://app.example.test/mcp' },
      },
      'PUT /api/ai/settings': {
        status: 200,
        body: { enabled: true, mcpUrl: 'https://app.example.test/mcp' },
      },
    });
    show(<AiConnectionsScreen api={api} permissions={['admin.settings']} />);
    expect(await screen.findByText('https://app.example.test/mcp')).toBeDefined();
    expect(screen.getByText(en.ai.none)).toBeDefined();
    fireEvent.click(await screen.findByRole('checkbox', { name: en.ai.enabled }));
    expect(await screen.findByText(en.ai.turnedOn)).toBeDefined();
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ enabled: true });
  });

  it('lets a person disconnect their own app, without the switch', async () => {
    const { api, calls } = fakeApi({
      'GET /api/ai/connections': { status: 200, body: { connections: [CONNECTION] } },
      [`DELETE /api/ai/connections/${CONNECTION.id}`]: { status: 204, body: null },
    });
    show(<AiConnectionsScreen api={api} permissions={['ai.connect']} />);
    fireEvent.click(await screen.findByRole('button', { name: en.ai.disconnect }));
    expect(screen.queryByRole('checkbox', { name: en.ai.enabled })).toBeNull();
    const confirm = await screen.findAllByRole('button', { name: en.ai.disconnect });
    fireEvent.click(confirm[confirm.length - 1]!);
    expect(await screen.findByText(en.ai.disconnected.replace('{{app}}', 'Claude'))).toBeDefined();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
  });
});
