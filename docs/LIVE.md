# Live call runbook

Use a dedicated Twilio demo project. Nightjar does not route real maintenance or public emergency calls. Do not use production phone numbers, building data or names. No part of the local setup buys a number, changes a provider account or places a test call.

## 1. Prepare HTTPS origins

Run Node 24.14+ and npm (or deploy via [Dokploy](DOKPLOY.md) / Docker Compose). Expose HTTPS endpoints without paths, trailing slashes, interstitials, redirects, or proxy authentication:

- `PUBLIC_URL` — Public HTTPS origin serving `apps/web` (port `3000`).
- `VOICE_PUBLIC_URL` — Public HTTPS origin serving `apps/voice` `/voice/*` routes and WebSocket upgrades (port `4187`). Leave `VOICE_PUBLIC_URL` empty if a reverse proxy routes `/voice/*` -> `voice:4187` and everything else -> `web:3000` under a single `PUBLIC_URL` domain.

When deployed behind a single reverse proxy (such as Dokploy Traefik), set `TRUST_ONE_PROXY=true`. Keep internal service ports unexposed when using external proxies. For a local tunnel on loopback (`127.0.0.1`), set `TRUST_LOOPBACK_PROXY=true`.

## 2. Choose the voice path

Copy `.env.example` to `.env` if absent. Set permissions with `chmod 600 .env`. Keep secrets outside git and logs. Set shared `DATABASE_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` (E.164), `PUBLIC_URL`, and `VOICE_PUBLIC_URL` across `web`, `voice`, and `worker`. Use the same Twilio account for the number, API key and TwiML App.

| VOICE_MODE | Extra settings | Intake |
|---|---|---|
| off | None | Free local simulator only |
| ivr | None | Keypad fallback. Use this to verify telephone wiring |
| relay | OPENAI_API_KEY | ConversationRelay with multilingual transcription, ElevenLabs v4 and optional text extraction |
| gpt-live | OPENAI_API_KEY, TWILIO_API_KEY, TWILIO_API_SECRET | Agent Connect with GPT-Live, then Relay and keypad on failure |

For the first call keep `DEMO_CALLBACKS_ENABLED=false`. Leave optional browser and PSTN settings empty until ready. The default models are `gpt-live-1.1` and `gpt-5.4-nano`. Verify your Twilio plan supports Media Streams, Agent Connect, and [ConversationRelay](https://www.twilio.com/docs/voice/conversationrelay). Trial restrictions can prevent live testing.

## 3. Wire Twilio

Use [Active Numbers](https://console.twilio.com/us1/develop/phone-numbers/manage/incoming) or the number's assigned TwiML App. Select **HTTP POST** for each URL, prefixed with `VOICE_PUBLIC_URL` (or `PUBLIC_URL` if unified by a proxy).

| Setting | Path |
|---|---|
| A call comes in / Voice Request URL | `/voice/inbound` |
| Call status changes / Voice Status Callback | `/voice/status` |
| Primary handler fails | An address on another host that serves [fallback.xml](../config/fallback.xml), such as a Twilio Function or TwiML Bin. Callers hear it when this server is down |
| Optional price-based [Usage Trigger](https://www.twilio.com/docs/usage/api/usage-trigger) | `/voice/usage` |

Do not point a number at a WebSocket. `apps/voice` generates short-lived single-use socket paths (`wss://<voice-host>/voice/socket/<key>`). Twilio signature validation uses the externally visible HTTPS URL and original form body. A hostname, scheme, proxy prefix, or auth token mismatch returns `403`.

For browser calling (`apps/web`), create a TwiML App using the same two `/voice/inbound` and `/voice/status` HTTP POST URLs. Set `TWILIO_TWIML_APP_SID`, a Voice-compatible `TWILIO_API_KEY` and `TWILIO_API_SECRET`, plus `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. Register the exact `PUBLIC_URL` hostname in Cloudflare Turnstile. Browser tokens expire after 15 minutes; `apps/web` requests automatic renewal via `/api/browser/renew` while return work is outstanding (up to 270 minutes or session expiry). Keep the browser tab open while waiting for incoming calls.

## 4. Verify before spending

```sh
npm ci
npm run check
npm run preflight
docker compose up -d --build --wait
```

From another terminal (or via `docker compose exec`), validate HTTPS, signature rejection, signed status POST, WebSocket upgrade/rejection, Twilio routing, and OpenAI model visibility without dialing or sending audio:

```sh
npm run preflight -- --online
```

This cannot prove the real carrier path, live session access, codec quality, AMD, delivery or price. Restart affected services after editing environment variables.

### Show a phone call on a screen

Select **Show my call on this screen** on the home page or the live desk. A computer shows a QR code that dials the number and enters the code. A phone shows a button that does the same. If Nora still asks for it, enter the eight digits on your own keypad. Never type a code supplied by someone else. A code is single use, valid for five minutes at most. If you skip it, the report continues without sharing it to a screen. A link gives no outbound permission.

After a linked report, open **Call back in another role** on the live desk. Under **Call as**, choose the resident, Jordan or the manager and select **Get a code**. Phone returns must present the same caller ID and the new code. Hidden numbers cannot return as staff. Browser roles use the signed client identity. A technician can press 1 to mark arrival or 2 then 1 to release an accepted job. The resident menu accepts 9 to disable return calls in the session. The manager reads an on-demand brief, limited to the first three cases. Use **Records**, then **Morning brief** for the full download.

### Let a real phone ring as a technician

This needs the browser calling settings above and `DEMO_CALLBACKS_ENABLED=true`. On the live desk, select **Use a phone** next to Alex, Priya or Jordan and scan the code with the phone that should ring. On that phone select **I'm ready** and allow the microphone. Keep the page open, because a sleeping page cannot ring. When Nora reaches that person, the phone rings through Twilio Voice. Answering, declining and ignoring the call all count, and so do a confirmed arrival time, **I'm here** and giving up the job. **Play Jordan on this screen** does the same in the current tab, and a computer that shows your call starts out as Jordan's phone.

A role without a live phone stays simulated, and the desk labels every person as simulated or real. A phone that stops checking in for 25 seconds counts as away, and the simulation takes its place. A session has one phone per role and can place twelve outbound calls.

When an eligible job has reached a manager, call back as the manager. The phone menu reads the most recent eligible escalation. Press 1 to request a simulated vendor or 2 to retry the team in 15 minutes, then press 1 again to confirm. Hang up for no change. No actual vendor is called or billed. Limit test plans to ten incoming phone calls per caller ID or five calls per verified browser identity in a 24-hour window. All callers together share `MAX_AI_CALLS_DAILY`; past that limit Nora answers with the keypad menu.

## 5. Run a consented smoke test

Use the [acceptance sheet](CALL_TESTS.md) for the full rehearsal, including negative tests, backup paths and failure recovery.

1. Call from an authorized test phone or a browser. Introduce a fictional ceiling leak next to a light at Harborview Lofts, 3B. Check that safety comes before location confirmation.
2. Try a routine dishwasher issue and a gas odor. A gas report must end with the safety script, without waiting for an address. Nobody is sent.
3. Enable `DEMO_CALLBACKS_ENABLED=true` only when ready for charges. For a browser check **Be the technician too**. At the separate resident update prompt use the keypad, 1 to accept or 2 to decline. Speech or silence cannot authorize return calls. Approved phones have a second keypad choice for the technician role. Alex and Priya are simulated unless a phone has joined as them. Answer the return call as Jordan, press 1, type 35 followed by #, then press 1. Wait for the resident update.
4. For phone returns, add only pre-authorized US or Canadian test numbers in `PSTN_TEST_NUMBERS`. An exact inbound caller match, a US/CA origin and consent are required. Configure restrictive [Twilio Geo Permissions](https://www.twilio.com/docs/voice/api/dialing-permissions-resources) too. Never open returns to arbitrary callers.
5. Test voicemail, busy and missed calls using approved testers. The fallback menu preserves Spanish from speech intake. On the initial English keypad menu press 8 for Spanish. Choose 1 for an active leak, 2 for gas, 3 for fire, 4 for CO, 5 for sparks, 6 for an appliance issue or 9 for immediate danger. Check [Twilio voice mappings](https://www.twilio.com/docs/voice/twiml/say/text-speech) for `en-US` and `es-US` before public testing.
6. Check the ticket, candidate decisions, callback result and first model audio metric on the browser session. At ETA plus 15 minutes check arrival. Explicit rejection starts a new search. Silence preserves the assignment and flags a simulated manager review.

## 6. Stop and recover

Use `npm run ops -- pause` (or `docker compose exec worker npm run ops -- pause`) to stop new AI intakes and queued return calls without restarting. Inbound falls back to keypad. Existing calls may still incur charges. Use `status` to inspect and `resume` to clear the pause. A signed price trigger at or above `USAGE_PAUSE_AT` (default 20 in the account currency) also pauses the demo. Twilio budgets and provider-side restrictions are separate layers.

For a hung deployment check `GET /health` on `web`, `voice`, and `worker`, plus `npm run ops -- status`. A timer that fails three times is isolated (`attempts >= 3`), causing `/health` on `web` and `worker` to return HTTP `503`. Other sessions continue processing. Fix the underlying error first, then run `npm run ops -- retry-stalled` to reset failed timers.

Enforce 24-hour retention on PostgreSQL snapshots/backups if enabled. Keep secrets and phone numbers out of tickets, screenshots and bug reports. A media stream in `apps/voice` cannot survive a process restart; `apps/worker` reconciles open call SIDs with Twilio and continues pending offers cleanly.
