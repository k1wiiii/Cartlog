// Test harness: runs the real migrations in an in-process Postgres (PGlite)
// with a minimal stand-in for the parts of Supabase they depend on
// (anon/authenticated roles, auth.users, auth.uid()).
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// `only(file)` picks which migrations to run (default: all of them), for
// tests that rebuild a database in a particular half-migrated state.
export async function createTestDb({ only = () => true } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    grant usage on schema auth to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant execute on function auth.uid() to anon, authenticated;
    -- Supabase's default broad grants, which the migrations must narrow:
    alter default privileges in schema public grant all on tables to anon, authenticated;

    -- Minimal stand-in for Supabase Storage (same shape and grants as the
    -- real storage.buckets / storage.objects, and the same foldername()).
    create schema storage;
    grant usage on schema storage to anon, authenticated;
    create table storage.buckets (
      id text primary key, name text not null, public boolean default false,
      file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text references storage.buckets (id),
      name text, owner uuid default auth.uid(), created_at timestamptz default now(),
      unique (bucket_id, name)
    );
    alter table storage.objects enable row level security;
    grant all on storage.objects to anon, authenticated;
    grant select on storage.buckets to anon, authenticated;
    create function storage.foldername(name text) returns text[] language plpgsql immutable as $$
    declare _parts text[];
    begin
      select string_to_array(name, '/') into _parts;
      return _parts[1:array_length(_parts, 1) - 1];
    end $$;
    grant execute on function storage.foldername(text) to anon, authenticated;
  `);
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    if (only(file)) await db.exec(readMigration(file));
  }
  return db;
}

export const readMigration = (file) => readFileSync(join(migrationsDir, file), "utf8");

export async function signUp(db, id, email, meta = {}) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, meta]);
}

// Runs fn as a signed-in user (uuid) or as 'anon', the way PostgREST would.
export async function as(db, user, fn) {
  await db.exec("reset role");
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user === "anon" ? "" : user]);
  await db.exec(user === "anon" ? "set role anon" : "set role authenticated");
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

export const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
export const affected = async (db, sql, params) => (await db.query(sql, params)).affectedRows ?? 0;
export async function errorOf(db, sql, params) {
  try {
    await db.query(sql, params);
    return null;
  } catch (e) {
    return e.message;
  }
}
