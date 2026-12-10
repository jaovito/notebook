CREATE TABLE integrations.oauth_state (
    model text NOT NULL,
    id text NOT NULL CHECK (length(id) = 64),
    envelope jsonb NOT NULL,
    expires_at timestamptz,
    consumed_at timestamptz,
    grant_id text CHECK (length(grant_id) = 64),
    grant_model text GENERATED ALWAYS AS (CASE WHEN grant_id IS NOT NULL THEN 'Grant' END) STORED,
    uid text CHECK (length(uid) = 64),
    user_code text CHECK (length(user_code) = 64),
    PRIMARY KEY(model,id),
    FOREIGN KEY(grant_model,grant_id) REFERENCES integrations.oauth_state(model,id) ON DELETE CASCADE
);

CREATE INDEX oauth_state_expiry ON integrations.oauth_state(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX oauth_state_grant ON integrations.oauth_state(grant_id,model) WHERE grant_id IS NOT NULL;
CREATE INDEX oauth_state_uid ON integrations.oauth_state(model,uid) WHERE uid IS NOT NULL;
CREATE INDEX oauth_state_user_code ON integrations.oauth_state(model,user_code) WHERE user_code IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.oauth_state TO notebook_app;
