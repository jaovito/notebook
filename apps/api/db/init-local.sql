-- The official Postgres image executes this once when initializing a local volume.
\getenv app_password NOTEBOOK_APP_PASSWORD
CREATE ROLE notebook_app LOGIN PASSWORD :'app_password';
CREATE DATABASE notebook_test;
