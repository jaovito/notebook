-- Synthetic interoperability fixtures are isolated from notebook and identity data.
CREATE SCHEMA mcp_probe;

CREATE TABLE mcp_probe.page (
    id smallint PRIMARY KEY CHECK (id = 1),
    shape text NOT NULL CHECK (shape IN ('triangle', 'square', 'circle')),
    revision integer NOT NULL CHECK (revision > 0)
);

CREATE TABLE mcp_probe.receipts (
    operation_id uuid PRIMARY KEY,
    base_revision integer NOT NULL,
    shape text NOT NULL,
    revision integer NOT NULL CHECK (revision = base_revision + 1)
);

INSERT INTO mcp_probe.page (id, shape, revision) VALUES (1, 'triangle', 1);
GRANT USAGE ON SCHEMA mcp_probe TO notebook_app;
GRANT SELECT, UPDATE (shape, revision) ON mcp_probe.page TO notebook_app;
GRANT SELECT, INSERT ON mcp_probe.receipts TO notebook_app;
