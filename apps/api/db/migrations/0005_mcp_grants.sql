CREATE SCHEMA integrations;

CREATE TABLE integrations.grants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES identity.owner_security(owner_id),
    auth_epoch bigint NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    client_id text NOT NULL,
    notebook_ids uuid[] NOT NULL CHECK (cardinality(notebook_ids) BETWEEN 1 AND 100),
    scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 6),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revoked_at timestamptz
);

CREATE UNIQUE INDEX grants_active_principal ON integrations.grants(issuer, subject, client_id)
WHERE revoked_at IS NULL;
GRANT USAGE ON SCHEMA integrations TO notebook_app;
GRANT SELECT, INSERT, UPDATE (revoked_at) ON integrations.grants TO notebook_app;

CREATE TABLE integrations.mutations (
    owner_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    grant_id uuid NOT NULL REFERENCES integrations.grants(id),
    request_digest text NOT NULL,
    document_id uuid NOT NULL,
    revision integer NOT NULL,
    PRIMARY KEY (owner_id, operation_id),
    FOREIGN KEY (owner_id, operation_id) REFERENCES documents.revisions(owner_id, operation_id) DEFERRABLE INITIALLY DEFERRED
);
GRANT SELECT, INSERT ON integrations.mutations TO notebook_app;
