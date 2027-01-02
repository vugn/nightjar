# Deploying Nightjar on Dokploy

Nightjar deploys cleanly to Dokploy as **1 managed PostgreSQL 17 service** plus **3 Dockerfile Applications** inside one private Dokploy Project network.

## Services topology

| Dokploy Service | Build Target | Port | Health Endpoint | Public Exposure |
|---|---|---|---|---|
| `nightjar-postgres` | Managed PostgreSQL 17 | `5432` | `pg_isready` | Internal network only |
| `nightjar-worker` | `Dockerfile.worker` | `4188` | `/health` | Internal network only |
| `nightjar-voice` | `Dockerfile.voice` | `4187` | `/health` | Public HTTPS (`VOICE_PUBLIC_URL`) + WSS |
| `nightjar-web` | `Dockerfile.web` | `3000` | `/health` | Public HTTPS (`PUBLIC_URL`) |

## 1. Create the PostgreSQL 17 database

1. Create a Dokploy PostgreSQL service (image `postgres:17-alpine`, database `nightjar`, user `nightjar`).
2. Copy its internal Dokploy Docker-network connection URI (`postgresql://<user>:<password>@<internal-host>:5432/nightjar`) for `DATABASE_URL`. Keep port `5432` closed to the public internet.

## 2. Create the three Applications

Point all three Applications to the same Git repository and branch (`main`), setting **Build Type: Dockerfile** with each service's dedicated Dockerfile at the repository root context:

1. **`nightjar-worker`** (`Dockerfile.worker`, container port `4188`, no public domain required)
2. **`nightjar-voice`** (`Dockerfile.voice`, container port `4187`, attach Traefik HTTPS domain, e.g. `https://voice.<your-domain>`)
3. **`nightjar-web`** (`Dockerfile.web`, container port `3000`, attach Traefik HTTPS domain, e.g. `https://<your-domain>`)

Ensure Traefik terminates TLS at the edge with WebSocket support enabled for `nightjar-voice`. Single-domain routing is also possible by routing `/voice/*` path traffic to `nightjar-voice:4187` and `/` to `nightjar-web:3000`.

## 3. Shared Environment Variables

Set these across `nightjar-web`, `nightjar-voice`, and `nightjar-worker` (keeping secrets encrypted in Dokploy):

```env
DATABASE_URL=postgresql://<user>:<password>@<postgres-internal-host>:5432/nightjar
VOICE_MODE=gpt-live
PUBLIC_URL=https://<your-web-domain>
VOICE_PUBLIC_URL=https://<your-voice-domain>
TRUST_ONE_PROXY=true
TRUST_LOOPBACK_PROXY=false
REQUIRE_WORKER_HEARTBEAT=true

TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+1...
TWILIO_API_KEY=SK...
TWILIO_API_SECRET=...
TWILIO_TWIML_APP_SID=AP...
OPENAI_API_KEY=sk-...
LIVE_MODEL=gpt-live-1.1
TEXT_MODEL=gpt-5.4-nano
TURNSTILE_SITE_KEY=...
TURNSTILE_SECRET_KEY=...
DEMO_CALLBACKS_ENABLED=false
PSTN_TEST_NUMBERS=
MAX_LIVE_SESSIONS=3
MAX_AI_CALLS_DAILY=30
MAX_OUTBOUND_DAILY=60
USAGE_PAUSE_AT=20
```

Set service-specific bind overrides cleanly:

- `nightjar-web`: `HOSTNAME=0.0.0.0`, `PORT=3000`
- `nightjar-voice`: `HOST=0.0.0.0`, `VOICE_PORT=4187`
- `nightjar-worker`: `HOST=0.0.0.0`, `WORKER_PORT=4188`

Keep `nightjar-voice` at `1` replica (per-call WebSocket tokens live in memory cleanly during the 45-second upgrade window). `nightjar-web` can scale horizontally because SSE fan-out uses PostgreSQL `LISTEN/NOTIFY`.

## 4. Deploy order and verification

1. Deploy `nightjar-postgres` first and wait until healthy.
2. Deploy `nightjar-worker` (applies `0001_init.sql` via PostgreSQL advisory lock and begins writing `worker_heartbeat`).
3. Deploy `nightjar-voice` and `nightjar-web`.
4. Verify health endpoints return HTTP `200`:
   - `GET https://<your-web-domain>/health`
   - `GET https://<your-voice-domain>/health`
5. In the Twilio Console (Active Number + TwiML App), configure:
   - Voice Request URL (`HTTP POST`): `https://<your-voice-domain>/voice/inbound`
   - Status Callback URL (`HTTP POST`): `https://<your-voice-domain>/voice/status`
   - Primary Handler Fails: an address on another host that serves [config/fallback.xml](../config/fallback.xml), such as a Twilio Function
6. From your machine (with matching `.env`), run `npm run preflight -- --online`. Confirm all HTTP/WebSocket signature probes, OpenAI model access, and Twilio webhook checks pass before setting `DEMO_CALLBACKS_ENABLED=true`.
