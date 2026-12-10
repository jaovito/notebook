ALTER TABLE integrations.mutations ADD COLUMN required_scope text
    CHECK (required_scope IN ('notes:create', 'notes:append', 'notes:edit'));
