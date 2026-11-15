# Backs up the Supabase production database to backups\<date-time>\ on this PC.
#
#   npm run backup:db
#
# Needs: the Supabase CLI (run through npx, nothing to install) and Docker
# Desktop running (the CLI uses it to run a pg_dump that matches Supabase's
# Postgres version).
#
# The database password is NOT part of the app and must never be: it gives
# full access, bypassing Row Level Security. Put the connection string in a
# file called .env.backup in the project folder (git-ignored, like every
# .env* file), on one line:
#
#   SUPABASE_DB_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
#
# (Supabase -> Connect -> Session pooler. Or the Direct connection, if your
# network supports IPv6.) Or set $env:SUPABASE_DB_URL for this one run.
#
# Three files are written, as Supabase recommends: roles.sql, schema.sql and
# data.sql. Restore steps are in docs/deployment.md. The newest 30 backups are
# kept; older ones are deleted. Receipt PHOTOS (Supabase Storage) are not in
# a database backup; see docs/deployment.md.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# 1. Find the connection string (never printed).
$dbUrl = $env:SUPABASE_DB_URL
$backupEnv = Join-Path $root ".env.backup"
if (-not $dbUrl -and (Test-Path $backupEnv)) {
  $line = Get-Content $backupEnv | Where-Object { $_ -match '^\s*SUPABASE_DB_URL\s*=' } | Select-Object -First 1
  if ($line) { $dbUrl = ($line -replace '^\s*SUPABASE_DB_URL\s*=\s*', '').Trim().Trim('"') }
}
if (-not $dbUrl) {
  Write-Error "SUPABASE_DB_URL is not set. Add it to .env.backup (see the top of scripts/backup-db.ps1)."
}
if ($dbUrl -notmatch '^postgres(ql)?://') {
  Write-Error "SUPABASE_DB_URL doesn't look like a postgresql:// connection string."
}

# 2. Docker must be running for the CLI's pg_dump.
try { docker info *> $null } catch { }
if ($LASTEXITCODE -ne 0) { Write-Error "Docker Desktop isn't running. Start it and try again." }

# 3. Dump roles, schema and data into a new dated folder.
$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$dir = Join-Path $root "backups\$stamp"
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$steps = @(
  @{ File = "roles.sql";  Args = @("--role-only") },
  @{ File = "schema.sql"; Args = @() },
  @{ File = "data.sql";   Args = @("--use-copy", "--data-only", "-x", "storage.buckets_vectors", "-x", "storage.vector_indexes") }
)
foreach ($step in $steps) {
  $out = Join-Path $dir $step.File
  Write-Host "Backing up $($step.File)..."
  # --remote=<url> (the older --db-url is deprecated and removed in CLI v4).
  & npx.cmd --yes supabase db dump "--remote=$dbUrl" -f $out @($step.Args)
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $out) -or (Get-Item $out).Length -eq 0) {
    Remove-Item -Recurse -Force $dir
    Write-Error "Backing up $($step.File) failed. Nothing was kept from this run."
  }
}

# 4. Keep the newest 30 backups.
Get-ChildItem (Join-Path $root "backups") -Directory |
  Sort-Object Name -Descending |
  Select-Object -Skip 30 |
  ForEach-Object { Remove-Item -Recurse -Force $_.FullName }

$size = "{0:N1} MB" -f ((Get-ChildItem $dir | Measure-Object Length -Sum).Sum / 1MB)
Write-Host "Done: backups\$stamp ($size). Copy it somewhere off this PC too (e.g. an encrypted cloud drive)."
