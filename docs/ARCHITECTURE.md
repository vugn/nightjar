# How Nightjar works

Nightjar separates web presentation, real-time telephony, and background dispatch into independent services coordination-backed by PostgreSQL 17:

- `apps/web` — Next.js 16 App Router console, HTTP-only session management, command API (`/api/command`), brief downloads, policy replay, browser Voice SDK token minting, and Server-Sent Events (`/api/events`) driven by PostgreSQL `LISTEN nightjar_events`.
- `apps/voice` — Fastify gateway handling signed Twilio webhooks (`/voice/*`), Media Streams (`@twilio/voice-sdk` / Agent Connect GPT-Live), and ConversationRelay WebSockets (`/voice/socket/:key`).
- `apps/worker` — Headless Node worker polling PostgreSQL jobs (`claimNext`), reconciling carrier legs (`reconcile`), stopping superseded carrier offers (`cancelSuperseded`), purging expired sessions, and writing `worker_heartbeat` telemetry.
- `packages/db` — Drizzle ORM schema (`schema.ts`), SQL migration (`migrations/0001_init.sql` with append-only audit triggers and cascading cleanup), `PgStore`, `PgEventHub`, and `MemoryStore` (used solely for zero-DB simulator replays).

The same policy engine and dispatcher run behind browser simulations and Twilio telephony adapters. Scenario replays execute inside an isolated `MemoryStore` with a virtual clock.

## One report, end to end

```mermaid
sequenceDiagram
    actor Caller
    participant Voice as Twilio Voice
    participant GW as apps/voice
    participant Nora as Agent Connect / GPT-Live
    participant DB as PostgreSQL 17
    participant Worker as apps/worker
    participant Web as apps/web
    Caller->>Voice: Call the configured number or use Voice JS
    Voice->>GW: Signed inbound POST
    GW->>DB: Allocate or authenticate a private session
    opt Private phone link
        GW-->>Voice: Gather a one-time code
        Voice->>GW: Signed digits
        GW->>DB: Consume the code for this leg
    end
    GW-->>Voice: Connect + one-use Stream URL
    Voice->>Nora: PCMU audio over signed WebSocket via GW
    Nora-->>Voice: Spoken response via GW
    loop Report and confirm
        Nora->>GW: report_turn with utterance and candidate facts
        GW->>GW: Validate, latch hazards and select policy
        GW-->>Nora: Exact next prompt
    end
    alt Life safety
        GW->>DB: Hold technician dispatch, log manager alert + NOTIFY
        GW-->>Voice: Static safety message and hangup
    else Immediate work
        opt Eligible return route
            GW-->>Voice: Ask for separate keypad permissions
            Voice->>GW: Signed choice
        end
        GW->>DB: Ticket + event + first job + NOTIFY in one transaction
        DB-->>Web: LISTEN nightjar_events -> SSE push
        Worker->>DB: Simulate Alex and Priya, reserve Jordan
        opt Tester plays Jordan
            Worker->>Voice: Create opt-in offer call
            Voice->>GW: Answer type, decision and confirmed ETA
        end
        GW->>DB: Commit acceptance, queue follow-up + NOTIFY
        opt Consented update
            Worker->>Voice: Create resident callback
            Voice->>GW: Delivery status
        end
        DB-->>Web: SSE updated state, policy, candidate and call records
    else Office queue
        GW->>DB: Save for morning, no offer
    end
```

## Where decisions live

- [intake.ts](../packages/core/intake.ts) collects facts, reads back the address and confirms the apartment. Candidate facts are schema checked. The language model cannot specify priority, a destination, a roster member or an authorization flag. The tool is closed over the server’s call identity. An untrusted utterance is still capable of containing wrong information.
- [models.ts](../packages/core/models.ts) instantiates a per-call [Agent Connect](https://github.com/twilio/twilio-agent-connect-typescript) channel. A speech session exchanges 8 kHz mu-law audio through [Media Streams](https://www.twilio.com/docs/voice/media-streams). Delegated tools feed the same state machine as text. A model error, silent channel or stalled first response closes the stream. A signed Connect action resumes unfinished intake with [ConversationRelay](https://www.twilio.com/docs/voice/conversationrelay), then an English or Spanish keypad flow. A completed report ends through TwiML.
- [triage](../packages/triage/index.ts) reads [policy YAML](../config/rules.yaml) at startup. Rows in a rule are alternatives. All conditions within a row must match. Highest priority wins. All matches at that level are retained. P0 conditions and script mappings are validated at startup. The recorded version fingerprints the YAML and bilingual scripts. A source revision is separately required for code-level provenance.
- [dispatch.ts](../packages/core/dispatch.ts) evaluates the unit, coverage tier and skill. It checks consent, availability, active assignments, wake limits and prior opt-outs. The ordering uses tier, fewer wake-ups, longest rest and stable roster position. The demo has at most 24 hours of local history. The 14-day ranking field therefore uses only the available slice. Each new ticket takes a staff snapshot. Rejected candidates and the rank list are retained on each offer event. Live calls and demo runs are counted apart, and replaying the one-minute night uses up nobody’s wake limit.
- [devices.ts](../packages/core/devices.ts) lets a phone or a browser tab take the place of one technician. The desk creates a random join key for one role, and the phone that opens it registers as a signed Voice JS client. While that page keeps checking in, the dispatcher places a real Twilio call to it. Otherwise it uses the simulated answer. The dispatch rules, the timers and the keypad steps are the same in both cases.
- [story.ts](../apps/web/src/lib/story.ts) and [direct.ts](../apps/web/src/scene/direct.ts) turn the stored events into the sentences and the camera moves on the live desk. They read the same records as the ticket page, so the scene cannot show something that did not happen.
- [brief.ts](../packages/core/brief.ts) re-executes the current policy against stored facts without side effects. The comparison includes severity, rules, the selected script, human review and dispatch. Morning summaries order life safety first. They are available on demand as text or a private voice menu.

## What each priority means

| Priority | Action |
|---|---|
| P0 | Select a fixed life-safety script immediately. Hold technician dispatch and simulate a manager alert. Do not wait for an address or contact emergency services. |
| P1 | Start a single-offer chain. A building-wide power outage or an urgent request for a person goes to a simulated manager. Two unanswered critical questions trigger urgent review. |
| P2 | Queue for priority office review. The no-working-toilet case can dispatch if a vulnerable occupant is reported. |
| P3 | Keep the report in the morning queue. |

A later denial cannot remove a P0 signal within the same intake. A new P0 with a matching known location also cancels open offers and pending vendor approvals there in the same session and channel family. Later urgent reports at that unit go to manager review for the rest of the demo session. Unknown locations cannot be reliably correlated. During GPT-Live intake, the server checks input transcript fragments for hazards independently of delegated tool arguments, at a short pause or response boundary. The AI can still misunderstand speech or fail to call the tool. The server does not measure what a caller actually heard. A selected script, exact transcript match and completed carrier leg are distinct evidence.

The [script library](../packages/scripts/index.ts) is for fictional US demonstrations. References include [PHMSA emergency response](https://primis.phmsa.dot.gov/stakeholder-comms/emergencyresponse/), [CDC electrical hazards](https://www.cdc.gov/natural-disasters/response/what-to-do-protect-yourself-from-electrical-hazards.html), [CPSC carbon monoxide guidance](https://www.cpsc.gov/safety-education/safety-guides/carbon-monoxide/carbon-monoxide-fact-sheet), [USFA high-rise fire safety](https://www.usfa.fema.gov/downloads/pdf/publications/high-rise-fire-safety-infographic.pdf) and [911.gov](https://www.911.gov/calling-911/). Independent professional review, local procedures and a staffed escalation route would be necessary before any operational use.

## Failures and concurrency

| Situation | Behavior |
|---|---|
| Duplicate request or dropped browser response | A transactional command receipt `(scope, key)` stores the response inside the same PostgreSQL write. Transport retries replay the receipt without repeating mutations. Signed TwiML callbacks replay their original response. |
| Two acceptances or cross-service writes | PostgreSQL transactions acquire a per-session advisory lock (`pg_advisory_xact_lock(hashtext(scope), 0)`). Worker job claims use non-blocking `pg_try_advisory_xact_lock` so two services never deadlock or commit conflicting acceptances. |
| Append-only audit history | PostgreSQL triggers (`no_rewrite` and `no_remove`) reject any `UPDATE` or partial `DELETE` on `events` while a sandbox exists. Full sandbox expiration/deletion cascades cleanly. |
| A second report | Open reports at the same location, compatible source and category can merge within 90 minutes. The neighbor scenario requires an explicit simulated link. Unrelated sandboxes never merge. |
| Lost create-call response | Reserve quota, a correlation link and a unique intent first. A signed status callback may bind the real SID. An ambiguous failure is never blindly redialed. Exactly-once delivery over the carrier network cannot be guaranteed. |
| Machine, fax or missing AMD | No incident details on a detected machine. Missing or unknown PSTN classification requires a human acknowledgment. A technician's acceptance without a confirmed ETA stays valid with no ETA. |
| Manager unavailable | A bounded retry is queued every 15 minutes for up to four additional rounds. The last state remains visibly uncovered. |
| Manager acknowledgment | Review shows the unit, reported hazard, language and prior offers. A tester may approve a simulated qualified vendor or schedule a retry. Each decision is bound to the session, ticket and current acknowledgment. The server rechecks eligibility and availability at approval. The phone flow requires a second keypad confirmation. |
| Three concurrent AI intakes | Further calls fall back to keypad until an AI slot frees up. Phone pairing, return menus and keypad-only sessions do not consume the AI quota. Relay fallback reuses the same reservation. |
| Arrival check | Queue at ETA plus 15 minutes. If the ETA is unknown, use a 45-minute estimate plus the buffer. An explicit no or a confirmed technician withdrawal restarts dispatch and excludes the prior assignee. An unanswered check keeps the assignment and flags simulated manager review. |
| Restart | PostgreSQL durability and transactional jobs preserve committed actions across container restarts. Active WebSocket audio streams in `apps/voice` RAM cannot resume mid-stream; `apps/worker` reconciles open call SIDs with Twilio and resumes pending offers. A stale or duplicate timer is ignored by round and offer identity. |

One `apps/voice` replica owns in-memory WebSocket upgrade tokens (`/voice/socket/:key`), while `apps/web` scales statelessly against shared PostgreSQL + `LISTEN/NOTIFY`.

## Security and retention

- [Twilio signatures](https://www.twilio.com/docs/usage/security) are checked against the configured voice public origin (`VOICE_PUBLIC_URL || PUBLIC_URL`) and original fields. WebSockets require both a signature and a short-lived one-use path bound to a CallSid. Outbound routes also have an expiring MAC. Carrier status notifications cannot reopen completed calls.
- The browser receives an HTTP-only same-site cookie, secure on HTTPS. Mutations require same-origin requests and the `x-nightjar: 1` header. The browser cannot choose a phone destination. Voice JS uses a server-verified Turnstile challenge and an assigned client identity.
- A web pairing code is random, stored as an HMAC digest, valid for at most five minutes and consumed transactionally. It moves only the new inbound leg. Subsequent phone roles need a fresh code from that session and the same caller-ID digest. Hidden numbers cannot return as staff. Browser roles act only on their own signed client session. This is a fictional role-play boundary, insufficient for real staff authentication.
- The server keeps structured reports, identifiers, approved return targets and event history within a PostgreSQL session. Raw local simulation chat is held in page memory. No call audio is recorded by this application. Twilio, OpenAI, speech recognition and hosting providers have separate processing policies. Keep secrets and database volumes private.
- Sessions expire after 24 hours. Expired sessions are inaccessible immediately and swept every 60 seconds by `apps/worker`. Deletion cascades to events, calls, identity rows, receipts and timers. This is logical deletion, not cryptographic erasure of storage or third-party logs. Opaque quota buckets can remain until their windows expire. Operator settings and usage notice deduplication survive purges.
- A join key is random, belongs to one role in one session and is stored as a digest. A phone that joins only ever sees the job it is offered and can only act on that job. Removing the role or ending the session ends the link.
- No real vendor or manager receives a call. In the sandbox only phones that joined as a technician, an opted-in Jordan role, the resident update and the arrival check can use the outbound network. Each session has a twelve-call outbound ceiling. The default global limits are 60 outbound attempts and 30 AI intakes. Each quota has its own fixed 24-hour window starting at first use. Operator pause, country restrictions and provider account budgets are independent layers. Inbound telephony and keypad time can still cost money.

## What the measurements mean

The UI reports the time between ticket creation and acceptance, the count of deferred tickets without an offer, and available voice-leg prices by ticket. A pending price is unknown. Values exclude OpenAI, transcription, TTS, recording-independent add-ons, subscriptions and tax. First-audio latency is measured from server-side channel initialization to the first model audio chunk. It excludes call setup and playback buffering. Confirm actual invoices and listening quality on a controlled live call before presenting real-world results.
