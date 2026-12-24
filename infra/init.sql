-- Runtime role: not an owner, not a superuser, cannot bypass row-level security.
CREATE ROLE hankra_app LOGIN PASSWORD 'hankra_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE DATABASE hankra_test OWNER hankra_owner;
