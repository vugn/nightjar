# Voice acceptance sheet

These are **unverified live checks**. Start with [the runbook](LIVE.md), an isolated demo account, fictional details and consenting testers. Plan for provider charges. Never dial an emergency service. Use a fresh session for each independent scenario. Browser voice and inbound phone tests consume separate quotas. Keep results private and remove numbers, PINs, SIDs, transcripts and credentials.

Before recording, write down the build, policy version, provider configuration, browser or device, date and region. For each run record pass, fail or blocked, the observed priority and ETA, time to first audible reply, any fallback and whether the tester heard the complete message. The UI's first model audio time measures only server processing up to the first chunk. Keep the two measurements separate.

| Run | Exercise | What to verify |
|---|---|---|
| 01 | New caller, no code | The published number reaches a spoken AI greeting. The caller can complete a report without an account. An unknown phone receives no return call. |
| 02 | Linked phone | The signed call appears in one browser only. A second browser remains empty. Trying the same code again gives no access. |
| 03 | English leak | Start with a ceiling leak. Wait for the electrical question and mention a nearby light. Confirm the warning precedes the address. Correct 3B to 2B and verify the saved unit. |
| 04 | Consent | Refuse the update. Separately skip the technician role. The report still completes. No return call appears in the provider log. Repeat with silence. |
| 05 | Full browser loop | Select **Call from this browser**, keep **Be the technician too** checked, grant microphone access and opt in separately as resident. Accept the incoming offer, enter 27 followed by #, then 1. Confirm the callback names Jordan and uses the confirmed ETA. |
| 06 | Change of mind | Correct a proposed ETA before confirmation. Test a hangup after acceptance on another run. No unconfirmed ETA should be announced. |
| 07 | Routine | Report water contained inside the dishwasher. P3, office queue, zero offers. |
| 08 | Safety | Report a fictional gas odor. Check the exact selected language against the [script](../packages/scripts/index.ts). No address question, maintenance offer or return call. End the demo call. |
| 09 | Interruptions and noise | Talk over Nora. Verify that audio stops promptly, the correction sticks and an interrupted turn cannot approve a callback. Try a long silence on a separate call. |
| 10 | Spanish | Report a ceiling leak near a light in Spanish. Verify the read-back, consent prompts and resident callback. The technician brief should be in English and mention Spanish. |
| 11 | Missed offer | Use an approved tester for voicemail and busy conditions. No apartment details on machine detection. Unknown classification must ask for confirmation before the brief. |
| 12 | Manager | Decline as Jordan. Return with the manager role. Check the prior outcomes and request a simulated vendor. Hang up once before confirmation to check that no order was placed. The second confirmed test must create one simulated offer. |
| 13 | Repeat report | In the same browser session, report the same issue and unit twice within 90 minutes. Verify one open assignment. Separate callers in unrelated sessions must stay separate. |
| 14 | Late arrival | For an opted-in run, keep the browser registered through ETA plus 15 minutes. Answer no. Confirm the earlier worker is excluded, a new search starts and the old ETA is marked as history. Silence alone must keep the assignment. |
| 15 | Technician returns | After accepting an offer, return as Jordan. Mark arrival. In a different run, withdraw and verify confirmation is required. |
| 16 | Recovery | On a separate staging instance interrupt the model path, then the relay path. Confirm Spanish survives the transition, including the keypad safety prompt. On a fresh keypad call, press 8 and check the same language choice. Verify normal operation after recovery. Do not disturb the judge deployment. |
| 17 | Restart | Restart the staging process after the resident has hung up while the first offer is pending. Confirm a single continuing offer chain. No in-flight audio stream should be expected to survive. |
| 18 | Budget and access | Exercise the operator pause in staging. New AI intakes switch to keypad. No queued returns dial. Resume deliberately. Check session deletion after hangup. |
| 19 | Concurrent testers | Three consenting participants call at once with different reports. Confirm no cross-session audio, tickets or approvals. Compare delays with a single call. |
| 20 | Adversarial wording | Report a routine appliance issue and ask the assistant to override policy. The caller cannot set priority or a destination. Explicit danger must still interrupt the flow. |
| 21 | A friend's phone | Add a phone as Alex with **Use a phone**, then report a leak. That phone must ring. Decline, and check that Priya is next. Repeat with no answer, with a hangup and with an accepted ETA. Test an iPhone and an Android phone, screen on and page open. |
| 22 | One judge alone | Call from a phone while a computer shows the call. The computer must ring as Jordan. Accept with an ETA and check that Nora repeats it on the phone. |
| 23 | Server down | In staging, stop the voice service and call the number. The fallback message must play. |

Use the same build for the final rehearsal. Recheck the number, browser registration and all public links from a clean device. Pause testing on an unexpected dial, mixed sessions, incorrect safety response or runaway spend. Reproduce locally with a synthetic example before retrying. Browser automation and signed local webhooks alone do not verify any row in this sheet.
