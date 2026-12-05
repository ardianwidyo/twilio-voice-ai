# Twilio Voice AI Hackathon — Brief

Source: https://twilio.devpost.com (rules read on 5 Dec 2026). Re-check the site for changes.

## Key dates
| What | When |
|---|---|
| Submission period | 1 Dec 2026 9:00 AM PT → **25 Jan 2027 5:00 PM PT** (26 Jan 08:00 WIB) |
| Promo code request ($25 Twilio credit) | by 22 Jan 2027 12:00 PM PT — form: https://forms.gle/ovVrkQKSnznaJCSC8 (no processing 23 Dec–4 Jan) |
| Winners announced | 19 Feb 2027 |

## What to build
A real-time, interactive Voice AI agent using **Twilio ConversationRelay** or **Agent Connect
(recommended)**, or Media Streams / Elastic SIP Trunking.

- **Track 1 – The Voice AI Agent:** voice-first agent or automated hotline (dispatcher, booking or
  support line, workflow automation triggered by calls).
- **Track 2 – The Voice-First NPC:** a persona/character that reacts to the caller in real time.

Must provide **a phone number to dial** or **an outbound-call trigger** to the judge's number
(this repo has both: the Twilio number and `POST /calls/outbound`).

> Note: ConversationRelay is **not available on Twilio trial accounts**. Request the $25 promo
> code, upgrade the account, then redeem under Billing → Add Funds → Promo Code.

## Submission checklist
- [ ] Public repo (GitHub/GitLab/Bitbucket) with all source, assets and setup instructions
- [ ] Open-source license detectable in the repo "About" panel (MIT `LICENSE` included)
- [ ] Text description of features and functionality
- [ ] Demo video < 3 min, public on YouTube, showing the project working; no copyrighted music
- [ ] Phone number used in the project
- [ ] (Optional) Architecture diagram — see README
- [ ] Explain what was built during the submission period (new or significantly modified)

## Judging (equal weight)
1. **Technological Implementation** — good use of ConversationRelay/Agent Connect; real-time speech,
   interruptions and latency handled well; non-trivial code; effective AI model integration.
2. **Design** — the call feels natural: clear turn-taking, fitting voice, graceful error handling.
3. **Potential Impact** — solves a real problem for a specific audience or is memorable enough to
   call back; the demo proves it.
4. **Innovation / Idea** — creative and original.

## Suggested first Spec Kit prompt
```
/speckit-specify Build <your idea> as a phone agent on this ConversationRelay foundation.
Target caller: <who>. Problem: <what>. A successful call: <outcome in one sentence>.
Must handle: interruptions, unclear speech, keypad input, handoff to a human, and a clean goodbye.
Track: <1 or 2>.
```
