# Nightjar

A resident calls at 2 AM. Water is coming through the ceiling, next to a light. The first technician misses the call. The second declines. Can the night desk find someone, get a real commitment and tell the resident when to expect help?

Nightjar is a voice-first hackathon project for small property managers. **Nora** handles the conversation. A versioned policy decides urgency. A durable PostgreSQL queue offers one job at a time and tracks it through the arrival check. Every decision has an inspectable reason.

![The live desk while Nora calls Jordan: the city at night, the call arcing to Jordan's house, and Jordan's phone ringing with the answers of Alex and Priya below it](docs/nightjar.jpg)

## Architecture at a glance

Nightjar runs as four coordinated services backed by **PostgreSQL 17** and **Drizzle ORM**:

- `apps/web` — Next.js 16 App Router site, live desk and authenticated session APIs (`PORT=3000`). The building, the street and the city behind every page are one three.js scene that follows the stored events.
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

Open [Nightjar](http://127.0.0.1:3000) once health checks pass (`3000/health`, `4187/health`, `4188/health`).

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

1. Select **Watch a night in one minute**. It plays by itself. Touch a phone at any moment to take over.
2. As Maya in 3B, select **Tell her about the leak**. Alex misses the call and Priya declines.
3. Answer Jordan's phone, select **I'll take it** and type **27#**. Answer Maya's phone to hear the arrival time.
4. Under **Records**, run **Recheck saved facts** to confirm that the same facts give the same priority. Download the **Morning brief**.
5. Change who is on shift under **Team** and run the night again.
6. Compare the other cases in a terminal: `npm run sim -- gas` ends in a safety hold, `npm run sim -- routine` waits for the morning and `npm run sim -- escalation` reaches the manager. `npm run sim -- chat` lets you type a whole call.

The film creates a private, persistent ticket and runs on shortened timers. It plays recorded demo audio without contacting a telephone network or paid AI service. Calling Nora needs the live setup below.

## Connect a phone and deploy

- Follow the [live call runbook](docs/LIVE.md) to configure HTTPS origins, Twilio numbers, TwiML Apps, OpenAI keys, Turnstile, and limits. Run `npm run preflight` locally and `npm run preflight -- --online` once public HTTPS is active.
- Follow the [Dokploy deployment guide](docs/DOKPLOY.md) to deploy `postgres`, `nightjar-worker`, `nightjar-voice`, and `nightjar-web` with internal `DATABASE_URL` and Traefik routing.

The configured number is on the home page and the live desk, and anyone can call it without a code or an account. **Show my call on this screen** links that call to the screen: scan the QR code, and the desk shows what Nora hears, which rule decides and who she calls. A caller who cannot be dialed back stays on the line and hears the dispatch as it happens: who was called, who declined and the confirmed ETA. A linked caller can return with a fresh code from the same phone to check status, work a job as Jordan or hear the manager brief.

**Real phones as technicians.** Nora's calls to the team can ring for real. On the live desk, **Use a phone** shows a QR code that turns a friend's phone into Alex's, Priya's or Jordan's. They can accept, decline or let it ring, and Nora moves on. When you are alone, the computer that shows your call rings as Jordan. Roles without a phone are simulated and labeled as such.

**Demo boundaries.** The building and roster are fictional. Technicians without a phone, manager acknowledgments and vendors are simulated. The tester can make a manager decision. The server can only call a browser registered in the same session or an explicitly preapproved test caller with separate permissions. There is no arbitrary dial form. A successful carrier callback does not prove the recipient heard the message. This software cannot send emergency services or real maintenance staff. In a US emergency contact 911 directly.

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
