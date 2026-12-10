CREATE SCHEMA documents;
CREATE SCHEMA sync;
CREATE SCHEMA assets;
CREATE SCHEMA infra;

CREATE TABLE sync.change_clock (
    owner_id uuid PRIMARY KEY REFERENCES identity.accounts(id),
    sequence bigint NOT NULL DEFAULT 0 CHECK (sequence >= 0)
);

CREATE TABLE assets.pdfs (
    owner_id uuid NOT NULL REFERENCES identity.accounts(id),
    asset_id uuid NOT NULL,
    digest text NOT NULL,
    byte_length integer NOT NULL CHECK (byte_length BETWEEN 1 AND 52428800),
    page_count integer NOT NULL CHECK (page_count BETWEEN 1 AND 500),
    envelope jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, asset_id)
);

CREATE TABLE documents.revisions (
    owner_id uuid NOT NULL REFERENCES identity.accounts(id),
    document_id uuid NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    sequence bigint NOT NULL CHECK (sequence > 0),
    notebook_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    request_digest text NOT NULL,
    source text NOT NULL CHECK (source IN ('owner','mcp')),
    pdf_asset_id uuid,
    envelope jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, document_id, revision),
    UNIQUE (owner_id, operation_id),
    UNIQUE (owner_id, sequence),
    FOREIGN KEY (owner_id, pdf_asset_id) REFERENCES assets.pdfs(owner_id, asset_id)
);

CREATE INDEX revisions_notebook ON documents.revisions(owner_id, notebook_id, document_id, revision DESC);

CREATE TABLE infra.outbox (
    owner_id uuid NOT NULL,
    document_id uuid NOT NULL,
    revision integer NOT NULL,
    page_count integer NOT NULL CHECK (page_count BETWEEN 1 AND 2000),
    renderer integer NOT NULL CHECK (renderer > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    dispatched_at timestamptz,
    PRIMARY KEY (owner_id, document_id, revision, renderer),
    FOREIGN KEY (owner_id, document_id, revision) REFERENCES documents.revisions(owner_id, document_id, revision)
);

CREATE INDEX outbox_pending ON infra.outbox(created_at) WHERE dispatched_at IS NULL;

CREATE TABLE infra.preview_jobs (
    job_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    document_id uuid NOT NULL,
    revision integer NOT NULL,
    renderer integer NOT NULL,
    page_index integer NOT NULL CHECK (page_index >= 0),
    state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','running','done','dead')),
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
    run_at timestamptz NOT NULL DEFAULT now(),
    lease_token uuid,
    lease_until timestamptz,
    UNIQUE (owner_id, document_id, revision, renderer, page_index),
    FOREIGN KEY (owner_id, document_id, revision, renderer) REFERENCES infra.outbox(owner_id, document_id, revision, renderer),
    CHECK ((state = 'running') = (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);

CREATE INDEX preview_jobs_due ON infra.preview_jobs(run_at) WHERE state = 'ready';
CREATE INDEX preview_jobs_expiring ON infra.preview_jobs(lease_until) WHERE state = 'running';

CREATE TABLE documents.previews (
    job_id uuid PRIMARY KEY REFERENCES infra.preview_jobs(job_id),
    envelope jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

GRANT USAGE ON SCHEMA documents, assets, sync, infra TO notebook_app;
GRANT SELECT, INSERT ON documents.revisions, documents.previews, assets.pdfs TO notebook_app;
GRANT SELECT, INSERT, UPDATE (sequence) ON sync.change_clock TO notebook_app;
GRANT SELECT, INSERT, UPDATE (dispatched_at) ON infra.outbox TO notebook_app;
GRANT SELECT, INSERT, UPDATE (state, attempts, run_at, lease_token, lease_until) ON infra.preview_jobs TO notebook_app;
