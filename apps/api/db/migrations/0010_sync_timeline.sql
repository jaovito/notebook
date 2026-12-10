CREATE TABLE sync.timeline (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    id uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO sync.timeline DEFAULT VALUES;
GRANT SELECT ON sync.timeline TO notebook_app;
