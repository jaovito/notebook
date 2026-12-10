ALTER TABLE identity.challenges ADD COLUMN pending_phc text;
CREATE INDEX admission_expiry ON identity.admission(expires_at);
CREATE INDEX guards_inactive ON identity.login_guards(window_start);
CREATE INDEX sessions_expiry ON identity.sessions(expires_at);
CREATE INDEX audit_retention ON identity.audit_events(occurred_at);

-- Keep retention authority independent of the application's insert-only audit role.
CREATE FUNCTION identity.expire_authentication_data() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    DELETE FROM identity.admission WHERE bucket IN
      (SELECT bucket FROM identity.admission WHERE expires_at < now() LIMIT 256 FOR UPDATE SKIP LOCKED);
    DELETE FROM identity.challenges WHERE digest IN
      (SELECT digest FROM identity.challenges WHERE expires_at < now() LIMIT 256 FOR UPDATE SKIP LOCKED);
    DELETE FROM identity.sessions WHERE digest IN
      (SELECT digest FROM identity.sessions WHERE expires_at < now() OR last_seen < now() - interval '24 hours' LIMIT 256 FOR UPDATE SKIP LOCKED);
    DELETE FROM identity.login_guards WHERE subject IN
      (SELECT subject FROM identity.login_guards WHERE window_start < now() - interval '24 hours'
       AND coalesce(last_failure,window_start) < now() - interval '24 hours'
       AND coalesce(lease_until,window_start) <= now() AND coalesce(locked_until,window_start) <= now() LIMIT 256 FOR UPDATE SKIP LOCKED);
    DELETE FROM identity.audit_events WHERE event_id IN
      (SELECT event_id FROM identity.audit_events WHERE occurred_at < now() - interval '90 days' LIMIT 256 FOR UPDATE SKIP LOCKED);
$$;
REVOKE ALL ON FUNCTION identity.expire_authentication_data() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.expire_authentication_data() TO notebook_app;
