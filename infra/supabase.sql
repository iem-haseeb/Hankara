-- Run once in the Supabase SQL editor, before the first migration. Choose a long random password.
-- This is the API's own login. It cannot bypass row-level security, unlike the built-in "postgres" user.
CREATE ROLE hankra_app LOGIN PASSWORD 'CHANGE-ME' NOCREATEDB NOCREATEROLE NOBYPASSRLS;
