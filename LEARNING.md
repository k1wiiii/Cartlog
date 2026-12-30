## Step 2: Dockerfile Craft & Secrets Hygiene

### Build Time Comparison (Cartlog)
* **Uncached / baseline build (`--no-cache`):** 1m 34.5s
* **Cached rebuild (after small component edit):** 18.4s (~5x faster)
* **Build context size:** 17.30 kB (verified via `--progress=plain`)

### What I Verified
* **`.dockerignore`:** Excluded `node_modules/`, `.next/`, `.git/`, and `.env` / `.env.*` (allowing only `.env.example`). Kept the build context small and prevented local artifacts and secrets from reaching the Docker daemon.
* **Layer caching:** Ordered `COPY package.json package-lock.json ./` and `RUN npm ci` before `COPY . .`. Confirmed `RUN npm ci` showed `CACHED` in the build log after editing a UI component.
* **Secrets hygiene:** Ran `docker run --rm cartlog:dev ls -la` and `docker history cartlog:dev` to confirm no `.env` files exist in the container or in any earlier image layer.
* **Debugging build logs:** Introduced an intentional TypeScript error and used `docker build --progress=plain` to pinpoint the exact failing file and line (`src/app/(app)/layout.tsx(19,7)`).

### Key Takeaways
* Order `Dockerfile` instructions from least-frequently changed (base image, dependencies) to most-frequently changed (source code) so edits don't invalidate expensive layers.
* Deleting a secret in a later `RUN` step does not remove it from the image—Docker layers are immutable, so the file remains in the earlier layer.
* To debug CI-only failures locally, run `docker build --no-cache --progress=plain` to bypass local cache, and check for untracked local files, missing env vars, or OS/case-sensitivity differences.

## Step 3: Multi-Stage Builds & Next.js Standalone

- **Reduction (`cartlog:dev`(1.56GB) -> `cartlog:prod`(312MB)):** ~1.25 GB smaller (~80% reduction)
- **Non-root user (`whoami`):** `nextjs` (non-root system user running `node server.js` on `HOSTNAME=0.0.0.0`, `PORT=3000`)
- **Build & runtime notes:**
  - Enabled `output: 'standalone'` in Next.js config and passed `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` via `ARG` / `ENV` in the `builder` stage so build-time inlining succeeded while `.env*` stayed out of the image.
  - Verified `--target builder` builds cleanly for debugging (`cartlog:builder`) and confirmed no `404` errors in browser DevTools Network tab for CSS, JS chunks, manifest, icons, and service worker.
- **Asset gotcha verified (Gate 4):** Commenting out `COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static` in `runner` caused missing styles and `404`s on `/_next/static/...` chunks; restoring the copy line and rebuilding resolved it.
- **Building with the public Supabase values:** load them into the shell first with `set -a; source .env.local; set +a`, or pass them directly:

  ```bash
  docker build \
    --build-arg NEXT_PUBLIC_SUPABASE_URL="$STAGING_SUPABASE_URL" \
    --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY="$STAGING_ANON_KEY" \
    --build-arg GIT_SHA="$(git rev-parse --short HEAD)" \
    -t "cartlog:staging-$(git rev-parse --short HEAD)" .
  ```

## Step 4: Linux fundamentals (filesystem) 
- A deleted file can still fill the disk : if df and du disagree, run sudo lsof +L1. On a live server, make the program reopen its logs instead of killing it, and set up log rotation.
- The hard link shared the inode, not the symlink

