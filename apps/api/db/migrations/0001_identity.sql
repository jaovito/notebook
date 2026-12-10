CREATE SCHEMA identity;

CREATE TABLE identity.accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    login_key text NOT NULL UNIQUE CHECK (login_key = lower(trim(login_key))),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    credential_version bigint NOT NULL DEFAULT 1 CHECK (credential_version > 0),
    auth_epoch bigint NOT NULL DEFAULT 1 CHECK (auth_epoch > 0)
);

CREATE TABLE identity.credentials (
    owner_id uuid PRIMARY KEY REFERENCES identity.accounts(id),
    password_phc text NOT NULL CHECK (password_phc LIKE '$argon2id$%')
);
