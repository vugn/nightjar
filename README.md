# Nightjar

A resident calls at 2 AM. Water is coming through the ceiling, next to a light. The first technician misses the call. The second declines. Can the night desk find someone, get a real commitment and tell the resident when to expect help?

Nightjar is a voice-first hackathon project for small property managers. **Nora** handles the conversation. A versioned policy decides urgency. A durable PostgreSQL queue offers one job at a time and tracks it through the arrival check. Every decision has an inspectable reason.

![Nightjar switchboard showing missed offer, decline, 35-minute acceptance and simulated resident callback](docs/switchboard.png)

## Architecture at a glance

Nightjar runs as four coordinated services backed by **PostgreSQL 17** and **Drizzle ORM**:

- `apps/web` — Next.js 16 App Router switchboard console and authenticated session APIs (`PORT=3000`).
- `apps/voice` — Fastify Twilio Voice webhook, Media Streams (`@twilio/voice-sdk` / Agent Connect GPT-Live), and ConversationRelay WebSocket gateway (`VOICE_PORT=4187`).
- `apps/worker` — Headless durable job worker, carrier leg reconciler, and heartbeat health server (`WORKER_PORT=4188`).
- `packages/db`, `packages/core`, `packages/triage`, `packages/dispatch`, `packages/scripts` — Shared PostgreSQL schema/migrations, `LISTEN/NOTIFY` event hub, rules engine, and dispatch state machine.

## Try it locally

Use Node.js 24.14 or newer, npm, and Docker Desktop. No Twilio or OpenAI keys are required for the local simulator.

### Full stack with Docker Compose

```sh
cp .env.example .env
docker compose up -d --build --wait
```

If port `5432` on your machine is already occupied by a local PostgreSQL server, pass `PG_LOCAL_PORT=55432 docker compose up -d --build --wait`. Inside the Compose network, `web`, `voice`, and `worker` talk to `postgres:5432` automatically.

Open [the switchboard](http://127.0.0.1:3000) once health checks pass (`3000/health`, `4187/health`, `4188/health`).

### Multi-terminal development

```sh
npm ci
PG_LOCAL_PORT=55432 npm run dev:db
DATABASE_URL=postgresql://nightjar:nightjar@127.0.0.1:55432/nightjar npm run dev:worker
DATABASE_URL=postgresql://nightjar:nightjar@127.0.0.1:55432/nightjar npm run dev:web
```

Optional voice gateway terminal (for live webhook testing):

```sh
DATABASE_URL=postgresql://nightjar:nightjar@127.0.0.1:55432/nightjar npm run dev:voice
```

1. Select **Try a call** and choose the ceiling leak. Give unit **3B**, confirm the address and choose whether to receive an update.
2. Watch Alex miss the offer and Priya decline. As Jordan, enter **27** minutes and accept. Check the resident update.
3. Add the neighbor report. Confirm that there is still one assignment. Check arrival now, mark arrived and resolve the ticket.
4. Expand **Audit & call details** and run **Recheck saved facts** to verify policy determinism. Download **Morning brief** from **Ticket log**.
5. Try gas odor and a dishwasher that keeps its water inside. Compare the safety hold with the morning queue.
6. In a fresh simulation, decline Jordan’s offer. Review the manager brief and approve the fictional Acme Plumbing offer or schedule a new search in 15 minutes. A safety hold has no vendor option.

The opening scene and scenario selector are accelerated replays. **Try a call** creates private, persistent tickets. Local simulation uses text and optional browser speech without contacting a telephone network or paid AI service.

## Connect a phone and deploy

- Follow the [live call runbook](docs/LIVE.md) to configure HTTPS origins, Twilio numbers, TwiML Apps, OpenAI keys, Turnstile, and limits. Run `npm run preflight` locally and `npm run preflight -- --online` once public HTTPS is active.
- Follow the [Dokploy deployment guide](docs/DOKPLOY.md) to deploy `postgres`, `nightjar-worker`, `nightjar-voice`, and `nightjar-web` with internal `DATABASE_URL` and Traefik routing.

The configured number appears on the live stage. A caller who cannot be dialed back stays on the line and hears the dispatch as it happens: who was called, who declined and the confirmed ETA. Use **Follow a phone call on this screen** to generate a single-use 8-digit keypad code. A linked caller can return with a fresh code from the same phone to check status, work a job as Jordan or hear the manager brief. Browser users can take these roles in their own registered session.

**Demo boundaries.** The building and roster are fictional. Alex, Priya, manager acknowledgments and vendors are simulated. The tester can play Jordan and make a manager decision. The server can only return a call to its registered browser or an explicitly preapproved test caller with separate permissions. There is no arbitrary dial form. A successful carrier callback does not prove the recipient heard the message. This software cannot send emergency services or real maintenance staff. In a US emergency contact 911 directly.

## How it works

```mermaid
flowchart LR
  A[Resident] --> B[Twilio Voice]
  B --> C[Agent Connect and GPT-Live]
  C --> D[Validated facts]
  C -->|fallback| E[ConversationRelay]
  E --> D
  E -->|fallback| F[Keypad]
  F --> D
  D --> G[Versioned triage]
  G --> H[Safety hold]
  G --> I[Serial dispatch]
  G --> J[Office queue]
  I --> K[Confirmed ETA]
  K --> L[Consented callback and arrival check]
```

See the [architecture and trade-offs](docs/ARCHITECTURE.md), [rules](config/rules.yaml), [demo roster](config/roster.demo.yaml), [English and Spanish scripts](packages/scripts/index.ts), and [live voice acceptance sheet](docs/CALL_TESTS.md).

## Verify and develop

| Command | Purpose |
|---|---|
| `npm run check` | Lint, type checking, PostgreSQL unit/integration tests and Next.js build |
| `npm run sim` | Run deterministic cases using a virtual clock |
| `npm run sim -- leak` | Print the full incident event sequence |
| `npm run sim -- chat` | Test the text intake in a terminal |
| `npm run eval` | Check 60 scripted English and Spanish conversations |
| `npm run eval -- --model` | Optional paid evaluation of structured model extraction on synthetic text |
| `npx playwright install chromium firefox webkit` | Install browser binaries for the UI tests |
| `npm run e2e` | Multi-process Next.js + Fastify + Worker + PostgreSQL Playwright E2E suite |
| `npm run ops -- status` | Check the callback gate, retained call counts, and stalled jobs |

The test suite uses real PostgreSQL 17 schemas, synthetic Twilio signatures, test phone numbers, and a fake carrier. Browser tests replace Turnstile, the Voice JS device transport and the model socket with test doubles while exercising real Next.js standalone/production servers, cross-process `LISTEN/NOTIFY` SSE, JWT issuance, signed TwiML routes, the Agent Connect SDK, keypad fallbacks, and both return calls. No fixture score represents real call accuracy, measured savings, customer feedback or production availability.

## Privacy and licensing

Use fictional details. The server retains structured incidents and call metadata in PostgreSQL for a 24-hour session. It stores no audio. **Clear session** deletes private records and queued work after active calls end. Short-lived abuse counters and third-party service records have separate retention. Keep the database private. Review [security and retention](docs/ARCHITECTURE.md#security-and-retention) before public testing.

[MIT](LICENSE) for the project. Font notices are included in [font licenses](apps/web/public/font-licenses.txt) and third-party dependency notices in [third-party licenses](apps/web/public/third-party-licenses.txt). External services and dependencies retain their own terms.
