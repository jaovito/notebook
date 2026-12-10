ALTER TABLE integrations.grants DROP CONSTRAINT grants_scopes_check;
ALTER TABLE integrations.grants ADD CHECK (cardinality(scopes) BETWEEN 1 AND 7);

CREATE TABLE integrations.exports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    grant_id uuid NOT NULL REFERENCES integrations.grants(id),
    document_id uuid NOT NULL,
    revision integer NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '15 minutes',
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','running','ready','failed')),
    lease uuid,
    lease_until timestamptz,
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
    total_bytes integer,
    chunk_count integer,
    digest text,
    FOREIGN KEY(owner_id, document_id, revision) REFERENCES documents.revisions(owner_id, document_id, revision),
    UNIQUE(grant_id,document_id,revision),
    CHECK ((state = 'running') = (lease IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX export_queue ON integrations.exports(state,expires_at);
CREATE TABLE integrations.export_chunks (
    job_id uuid NOT NULL REFERENCES integrations.exports(id) ON DELETE CASCADE,
    chunk_index integer NOT NULL CHECK (chunk_index >= 0),
    envelope jsonb NOT NULL,
    PRIMARY KEY(job_id,chunk_index)
);
GRANT SELECT, INSERT, UPDATE (state,lease,lease_until,attempts,total_bytes,chunk_count,digest), DELETE ON integrations.exports TO notebook_app;
GRANT SELECT, INSERT ON integrations.export_chunks TO notebook_app;
