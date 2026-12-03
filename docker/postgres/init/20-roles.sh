#!/usr/bin/env bash
set -Eeuo pipefail

: "${POSTGRES_USER:=postgres}"
: "${POSTGRES_DB:?POSTGRES_DB is required}"
: "${AKAW_PASSWORD:?AKAW_PASSWORD is required}"
: "${APP_MIGRATOR_PASSWORD:?APP_MIGRATOR_PASSWORD is required}"
: "${APP_RUNTIME_PASSWORD:?APP_RUNTIME_PASSWORD is required}"
: "${APP_BOSS_PASSWORD:?APP_BOSS_PASSWORD is required}"

psql \
    --username "$POSTGRES_USER" \
    --dbname "$POSTGRES_DB" \
    --set=ON_ERROR_STOP=1 \
    --set=database_name="$POSTGRES_DB" \
    --set=akaw_password="$AKAW_PASSWORD" \
    --set=app_migrator_password="$APP_MIGRATOR_PASSWORD" \
    --set=app_runtime_password="$APP_RUNTIME_PASSWORD" \
    --set=app_boss_password="$APP_BOSS_PASSWORD" \
    <<'SQL'

CREATE ROLE akaw
    WITH LOGIN NOINHERIT
    NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS
    PASSWORD :'akaw_password';

CREATE ROLE app_migrator
    WITH LOGIN
    NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS
    PASSWORD :'app_migrator_password';

CREATE ROLE app_runtime
    WITH LOGIN
    NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS
    CONNECTION LIMIT 20
    PASSWORD :'app_runtime_password';

CREATE ROLE app_boss
    WITH LOGIN INHERIT
    NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS
    CONNECTION LIMIT 20
    PASSWORD :'app_boss_password';

GRANT app_migrator TO akaw WITH INHERIT FALSE, SET TRUE;
GRANT app_runtime TO app_boss WITH INHERIT TRUE, SET FALSE;

ALTER DATABASE :"database_name" OWNER TO akaw;

REVOKE ALL PRIVILEGES ON DATABASE :"database_name" FROM PUBLIC;

GRANT CONNECT, TEMPORARY
    ON DATABASE :"database_name"
    TO akaw, app_migrator, app_runtime, app_boss;

GRANT CREATE ON DATABASE :"database_name"
    TO app_boss, app_migrator;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

GRANT USAGE, CREATE ON SCHEMA public
    TO akaw, app_migrator;

GRANT USAGE ON SCHEMA public
    TO app_runtime;

CREATE SCHEMA drizzle AUTHORIZATION app_migrator;

GRANT USAGE, CREATE ON SCHEMA drizzle
    TO app_migrator;

ALTER DEFAULT PRIVILEGES
    FOR ROLE app_migrator
    IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLES TO app_runtime;

ALTER DEFAULT PRIVILEGES
    FOR ROLE app_migrator
    IN SCHEMA public
    GRANT USAGE, SELECT
    ON SEQUENCES TO app_runtime;

ALTER DEFAULT PRIVILEGES
    FOR ROLE app_migrator
    IN SCHEMA public
    GRANT USAGE
    ON TYPES TO app_runtime;

SQL