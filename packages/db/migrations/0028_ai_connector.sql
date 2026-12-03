-- 0028 The AI connector (AIC-1 plan; AIC-02…AIC-06; D-133, D-134, D-135): the shop's switch, one-time sign-in codes,
-- connections, their tokens and the journal of tool calls. Tenant rows under forced RLS; not synced to the counters
-- and not audited by triggers (a token's last use isn't history); the switch and every connection's start and end
-- are written to erp.audit_log by the API. Only SHA-256 hashes of codes and tokens are stored (as sessions, D-081).

-- The shop's switch (D-134): off until the owner turns it on. No row = off.
CREATE TABLE erp.ai_settings (
  tenant_id uuid PRIMARY KEY REFERENCES erp.tenants (id),
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL,
  updated_by_user_id uuid
);
SELECT erp.enable_tenant_rls('erp.ai_settings');

-- A connection: one AI app signed in as one person. Ends at ended_at; never deleted.
CREATE TABLE erp.ai_connections (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL REFERENCES erp.tenants (id),
  user_id uuid NOT NULL,
  -- The client ID metadata document's URL, and the name it gave.
  client_id text NOT NULL,
  client_name text NOT NULL,
  scope text NOT NULL,
  -- The MCP URL the tokens were issued for (RFC 8707).
  resource text NOT NULL,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL,
  -- 90 days after it was made, whatever its use.
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  end_reason text CHECK (end_reason IN ('disconnected', 'sessions_ended', 'refresh_reused', 'code_reused')),
  ended_by_user_id uuid,
  FOREIGN KEY (tenant_id, user_id) REFERENCES erp.users (tenant_id, id),
  UNIQUE (tenant_id, id)
);
CREATE INDEX ai_connections_user_idx ON erp.ai_connections (tenant_id, user_id);
SELECT erp.enable_tenant_rls('erp.ai_connections');

-- A one-time authorization code (10 minutes). connection_id: the connection it made, ended if the code comes back.
CREATE TABLE erp.ai_auth_codes (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL REFERENCES erp.tenants (id),
  user_id uuid NOT NULL,
  code_hash bytea NOT NULL UNIQUE,
  client_id text NOT NULL,
  client_name text NOT NULL,
  redirect_uri text NOT NULL,
  -- PKCE S256 only.
  code_challenge text NOT NULL,
  resource text NOT NULL,
  scope text NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  connection_id uuid,
  FOREIGN KEY (tenant_id, user_id) REFERENCES erp.users (tenant_id, id),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES erp.ai_connections (tenant_id, id)
);
SELECT erp.enable_tenant_rls('erp.ai_auth_codes');

-- Access (1 hour) and refresh tokens. A refresh token is spent on use (used_at) and replaced.
CREATE TABLE erp.ai_tokens (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL REFERENCES erp.tenants (id),
  connection_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  FOREIGN KEY (tenant_id, connection_id) REFERENCES erp.ai_connections (tenant_id, id)
);
CREATE INDEX ai_tokens_connection_idx ON erp.ai_tokens (tenant_id, connection_id);
SELECT erp.enable_tenant_rls('erp.ai_tokens');

-- The journal (AIC-06): every tool call, whatever its outcome.
CREATE TABLE erp.ai_tool_calls (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL REFERENCES erp.tenants (id),
  connection_id uuid NOT NULL,
  user_id uuid NOT NULL,
  at timestamptz NOT NULL,
  tool text NOT NULL,
  arguments jsonb NOT NULL,
  -- The route's HTTP status; null when the call never reached a route.
  status smallint,
  outcome text NOT NULL CHECK (outcome IN ('ok', 'refused', 'invalid', 'error')),
  duration_ms integer NOT NULL,
  request_id text,
  FOREIGN KEY (tenant_id, connection_id) REFERENCES erp.ai_connections (tenant_id, id)
);
CREATE INDEX ai_tool_calls_connection_idx ON erp.ai_tool_calls (tenant_id, connection_id, at);
SELECT erp.enable_tenant_rls('erp.ai_tool_calls');

-- ai.connect (D-134) for the roles made from the Manager, Accountant and Purchaser templates, as the templates now have
-- it (spec §15 question 2); the Owner's `*` covers it. As 0020: the tenants found with RLS off, each changed in its
-- own context.
-- BEGIN ai-connect
ALTER TABLE erp.roles NO FORCE ROW LEVEL SECURITY;
ALTER TABLE erp.roles DISABLE ROW LEVEL SECURITY;
CREATE TEMPORARY TABLE ai_connect_tenants ON COMMIT DROP AS
  SELECT DISTINCT tenant_id FROM erp.roles
  WHERE template_key IN ('manager', 'accountant', 'purchaser') AND NOT 'ai.connect' = ANY (permissions);
ALTER TABLE erp.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp.roles FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM ai_connect_tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE erp.roles SET permissions = array_append(permissions, 'ai.connect')
    WHERE template_key IN ('manager', 'accountant', 'purchaser') AND NOT 'ai.connect' = ANY (permissions);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END ai-connect
