# Karès — Deploy to Railway

This folder is the complete, standalone Karès app: the same profiles,
like/pass, matches, messages, photos, safety tools, and moderation as the
Muse version — with no Muse-only code left in it. One Railway service
runs everything.

## What's in the package

| File / folder | What it is |
| --- | --- |
| `client/src/App.tsx` | The full Karès interface (Discover feed, Matches, chat, Profile, sign-up/sign-in, safety menus, moderation, Privacy + Terms) |
| `client/src/api.ts` | Browser client — talks to the server's `POST /api` |
| `client/src/theme.css` | Karès styling (Tailwind v4) |
| `client/src/assets/kares-logo.webp` | The approved Karès logo |
| `client/build.mjs` | Builds the client (Tailwind + Bun bundle) into `client/dist` |
| `server/index.ts` | The whole backend: SQLite database, photo storage, all 30 app actions, static file serving |
| `server/schema-reference.ts` | The original Muse database schema, kept for reference — the standalone server creates the same tables itself |
| `Dockerfile` | Builds and runs the app on Railway (Bun) |
| `railway.json` | Railway config: Dockerfile build + `/health` healthcheck |
| `.env.example` | The one variable to set: `DATA_DIR=/data` |

## How it works

- **Accounts & data** live in a SQLite file (`kares.db`) — no separate
  database service to pay for.
- **Photos** are stored as files next to the database and served at
  `/photos/…`.
- Both live in the folder named by `DATA_DIR`. On Railway that folder is a
  **volume**, so data survives redeploys.
- **The first account created becomes the moderator** (report queue,
  sample-profile removal, moderator team) — same rule as the Muse version.
- The 12 founding profiles are **sample/template profiles** (initial
  avatars, no real people). A moderator can remove them from the Profile
  tab before public launch.

## Deploy steps

1. **Put this folder in its own GitHub repo** (or use the Railway CLI —
   step 2b). Every file in this folder goes in, including the hidden
   `.env.example`, `.gitignore`, and `.dockerignore` files.
2. **Create the Railway service**
   - a) GitHub: railway.com → New Project → Deploy from GitHub repo →
     pick the repo. Railway reads `railway.json` and builds the
     `Dockerfile` automatically.
   - b) CLI: install the Railway CLI, then run `railway login`,
     `railway init`, and `railway up` from inside this folder.
3. **Add a volume (do not skip this)** — in the service: Settings →
   Volumes → New Volume, mount path **`/data`**, size 1 GB to start.
   Without it, every redeploy wipes all accounts, messages, and photos.
4. **Set the variable** — service → Variables → add `DATA_DIR` = `/data`.
   (Railway sets `PORT` itself.)
5. **Deploy and open it** — wait for the build, then Settings → Networking
   → Generate Domain. Open the `*.up.railway.app` address: Karès should
   load. Create **your** account first — the first account is the
   moderator.
6. **Add your own domain (optional)** — buy the domain at Porkbun
   (~$11.81/year), then in Railway: Settings → Networking → Custom
   Domain, and add the DNS record Railway shows you in Porkbun's DNS
   panel. HTTPS is automatic.
7. **Before you announce it** — sign in as moderator → Profile tab →
   Moderation → remove the 12 founding sample profiles (or keep them,
   clearly samples, while you test with friends).

## Cost

- Railway: about **$10/month** (usage-based; the app is small).
- Domain (Porkbun): about **$11.81/year**.
- Photos and database are on the Railway volume — no Cloudflare R2 or
  other service needed at this size.

## Run it locally first (optional)

You need [Bun](https://bun.sh) installed:

```sh
bun install
bun run build
bun run start
```

Then open http://localhost:3000 — data lands in `./data` (delete that
folder to start fresh).

## Good to know

- Backups: download `kares.db` plus the `photos` folder from the volume —
  that is the entire app state.
- The app has no email sending: no password-reset emails. Members who
  forget a password can't reset it yet — worth knowing before launch.
- Keep at least one moderator at all times; the app enforces this itself.
