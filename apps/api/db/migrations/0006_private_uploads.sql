CREATE TABLE assets.uploads (
    owner_id uuid NOT NULL REFERENCES identity.accounts(id),
    asset_id uuid NOT NULL,
    expected_digest text NOT NULL CHECK (expected_digest ~ '^[0-9a-f]{64}$'),
    expected_bytes integer NOT NULL CHECK (expected_bytes BETWEEN 1 AND 52428800),
    expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '24 hours',
    page_count integer CHECK (page_count BETWEEN 1 AND 500),
    envelope jsonb,
    PRIMARY KEY (owner_id, asset_id),
    CHECK ((envelope IS NULL) = (page_count IS NULL))
);
CREATE INDEX uploads_expiry ON assets.uploads(expires_at);
CREATE INDEX pdfs_age ON assets.pdfs(created_at);
CREATE INDEX revisions_pdf_ref ON documents.revisions(owner_id,pdf_asset_id) WHERE pdf_asset_id IS NOT NULL;
GRANT SELECT,INSERT,DELETE,UPDATE(envelope,page_count) ON assets.uploads TO notebook_app;

CREATE FUNCTION assets.collect_expired() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    candidate record;
BEGIN
    DELETE FROM assets.uploads u USING (
        SELECT owner_id,asset_id FROM assets.uploads WHERE expires_at<=clock_timestamp()
        ORDER BY expires_at LIMIT 32 FOR UPDATE SKIP LOCKED
    ) expired WHERE (u.owner_id,u.asset_id)=(expired.owner_id,expired.asset_id);

    FOR candidate IN
        SELECT p.owner_id,p.asset_id FROM assets.pdfs p
        WHERE p.created_at < clock_timestamp()-interval '7 days'
          AND NOT EXISTS (SELECT 1 FROM documents.revisions d WHERE (d.owner_id,d.pdf_asset_id)=(p.owner_id,p.asset_id))
        ORDER BY p.created_at LIMIT 16 FOR UPDATE SKIP LOCKED
    LOOP
        IF pg_try_advisory_xact_lock(hashtextextended(candidate.owner_id::text || '/' || candidate.asset_id::text, 7)) THEN
            DELETE FROM assets.pdfs p WHERE (p.owner_id,p.asset_id)=(candidate.owner_id,candidate.asset_id)
                AND NOT EXISTS (SELECT 1 FROM documents.revisions d WHERE (d.owner_id,d.pdf_asset_id)=(p.owner_id,p.asset_id));
        END IF;
    END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION assets.collect_expired() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assets.collect_expired() TO notebook_app;
