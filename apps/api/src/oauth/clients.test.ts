import { describe, expect, it } from 'vitest';

import { clientDirectory, clientUrl, pkceMatches, readDocument, redirectAllowed } from './clients';

// The AI connector's client checks (AIC-1 plan §3, D-133).

describe('PKCE S256', () => {
  it('matches the RFC 7636 appendix B example and nothing else', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(pkceMatches(verifier, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(true);
    expect(pkceMatches(verifier, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cX')).toBe(false);
    expect(pkceMatches('short', 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(false);
  });
});

describe('client IDs', () => {
  const hosts = ['claude.ai', 'chatgpt.com'];
  it('takes https URLs on an allowed host or its subdomains, with a path', () => {
    expect(clientUrl('https://claude.ai/oauth/client.json', hosts)).not.toBeNull();
    expect(clientUrl('https://api.claude.ai/client.json', hosts)).not.toBeNull();
    expect(clientUrl('https://chatgpt.com/oauth/client.json', hosts)).not.toBeNull();
  });
  it('refuses other hosts, http, a bare origin, ports, fragments and look-alikes', () => {
    for (const id of [
      'https://evil.example/client.json',
      'http://claude.ai/client.json',
      'https://claude.ai/',
      'https://claude.ai:8443/client.json',
      'https://claude.ai/client.json#x',
      'https://notclaude.ai/client.json',
      'https://claude.ai.evil.example/client.json',
      'not a url',
    ])
      expect(clientUrl(id, hosts), id).toBeNull();
  });
});

describe('client documents', () => {
  const id = 'https://claude.ai/client.json';
  it('must name themselves and list redirects; public clients only', () => {
    expect(
      readDocument(id, { client_id: id, client_name: 'Claude', redirect_uris: ['https://claude.ai/cb'] }),
    ).toEqual({
      clientId: id,
      clientName: 'Claude',
      redirectUris: ['https://claude.ai/cb'],
    });
    expect(
      readDocument(id, { client_id: 'https://claude.ai/other.json', redirect_uris: ['https://x'] }),
    ).toBeNull();
    expect(readDocument(id, { client_id: id, redirect_uris: [] })).toBeNull();
    expect(
      readDocument(id, {
        client_id: id,
        redirect_uris: ['https://x'],
        token_endpoint_auth_method: 'client_secret_basic',
      }),
    ).toBeNull();
    expect(readDocument(id, { client_id: id, redirect_uris: ['https://x'] })!.clientName).toBe('claude.ai');
  });

  it('allows the listed redirects exactly, and a loopback one on any port', () => {
    const doc = {
      clientId: id,
      clientName: 'C',
      redirectUris: ['https://claude.ai/cb', 'http://127.0.0.1/callback'],
    };
    expect(redirectAllowed(doc, 'https://claude.ai/cb')).toBe(true);
    expect(redirectAllowed(doc, 'https://claude.ai/cb/')).toBe(false);
    expect(redirectAllowed(doc, 'http://127.0.0.1:51000/callback')).toBe(true);
    expect(redirectAllowed(doc, 'http://127.0.0.1:51000/other')).toBe(false);
    expect(redirectAllowed(doc, 'http://localhost:51000/callback')).toBe(false);
    expect(redirectAllowed(doc, 'http://evil.example:51000/callback')).toBe(false);
  });

  it('fetches a document once an hour, and never for a host not allowed', async () => {
    const urls: string[] = [];
    let at = 0;
    const find = clientDirectory(
      ['claude.ai'],
      (url) => {
        urls.push(url);
        return Promise.resolve({ client_id: url, redirect_uris: ['https://claude.ai/cb'] });
      },
      () => at,
    );
    expect(await find(id)).not.toBeNull();
    expect(await find(id)).not.toBeNull();
    expect(await find('https://evil.example/c.json')).toBeNull();
    expect(urls).toEqual([id]);
    at = 3600_001;
    await find(id);
    expect(urls).toEqual([id, id]);
  });
});
