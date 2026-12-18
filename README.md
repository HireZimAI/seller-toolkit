# Seller toolkit

Three browser tools for academy students who sell AI services and hand delivery to a pod:

| Page | Who sees it | What it does |
| --- | --- | --- |
| `index.html` — Discovery call companion | The student, on a second screen during call 1 | Walks four lanes (get clients, convert, deliver, keep and grow), records the owner's words and numbers, ranks the problems, writes the pod brief and the handoff checklist |
| `present.html` — Call-2 presentation | The client, screen-shared on call 2 | Builds a deck from the saved audit: what we heard, one fix per slide with a demo or before/after and anonymised proof, where to start, pricing options, next steps |
| `cards.html` — Pattern cards | The student, for study | One card per problem pattern, with the questions to ask and what to show |

`patterns.js` is the single source of truth for the 17 problem patterns. All three pages read it. Correct a pattern there and every page changes.

Plain HTML, CSS and JavaScript. No framework, no build step, no dependencies. Fonts load from Google Fonts.

## Run it locally

Open `index.html` in a browser. Or serve the folder:

```bash
npx serve .
```

## Deploy to Railway

1. Railway → New project → Deploy from GitHub repo → this repository, branch `main`.
2. No settings needed: Railway installs the one dependency (`serve`) and runs `npm start`, which serves the folder on Railway's `PORT`.
3. Settings → Networking → Generate domain, or add a custom domain such as `tools.hirezim.ai` and the CNAME record Railway shows.

Railway has no built-in member login. To limit it to paying members, put the custom domain behind Cloudflare Access (see below): proxy the domain through Cloudflare and add the Access application on it.

## Deploy to Cloudflare Pages

1. Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git → pick this repository.
2. Framework preset: **None**. Build command: **leave empty**. Build output directory: **`/`**.
3. Add a custom domain, for example `tools.hirezim.ai`.

All three pages must be served from the **same domain**. Audits are kept in the browser's storage, which is per domain, so the presentation only sees audits made in the companion on the same domain.

### Limit it to paying members

Use Cloudflare Access (Zero Trust) in front of the Pages domain. No code changes.

1. Zero Trust → Access → Applications → Add → Self-hosted → the tools domain.
2. Login method: **One-time PIN** (emailed code, like Heartbeat's magic links).
3. Policy: Allow → Include → **Emails** → the members' addresses (or an email list).
4. Remove a member's email when they leave the program.

Check Cloudflare's current Zero Trust pricing and seat limits before rollout. Keep the member list in step with Heartbeat by hand at first; Heartbeat's API (Grow and Scale plans) can automate it later.

## Deploy inside Go High Level

GHL pages take one block of HTML at a time, so use the single-file builds:

```bash
node build.mjs
```

This writes `dist/index.html`, `dist/present.html` and `dist/cards.html`, each with `patterns.js` inlined. To point the links between pages at your GHL page URLs, create `links.json` first:

```json
{"index.html": "/companion", "present.html": "/presentation", "cards.html": "/pattern-cards"}
```

Paste each file into a Custom HTML/JS element on its own GHL page, all on the same domain. Check that GHL's custom code element accepts the file size (the companion is about 30 KB) and allows inline scripts. If it does not, host on Cloudflare Pages and link to it from GHL instead.

Re-run `node build.mjs` after every change to `patterns.js` or a page. `dist/` is committed so a non-developer can copy the files without running anything.

## Data and privacy

- Everything saves in the student's own browser (`localStorage`, key `hz-call-companion-v1`). Nothing is sent to any server.
- **Move audit** (companion header) copies an audit as a text code, to paste on another device or keep in a document as a backup.
- Audits hold the business owner's words and numbers. Students should not post audit codes in public places.

## Rules the content must keep

- **Anonymity:** no client, student or brand names anywhere a student or prospect sees, and no identifying details (exact location counts, dates). Describe clients by industry only. This applies to `pr` (proof) lines in `patterns.js`.
- **No delivery promises on call 2:** the presentation shows no dates, durations or tool names. Timelines, tools and running costs come from the pod's 3DX after the pod is hired.
- **White-label:** the presentation shows the student's company name, never HireZim's.
- **Estimates only from the owner's numbers:** every figure is built from what the owner said and labelled as an estimate.

## Editing patterns

Each pattern in `patterns.js` has:

| Field | Meaning |
| --- | --- |
| `id`, `l`, `n` | Id, lane (0 get clients, 1 convert, 2 deliver, 3 keep and grow), name |
| `says`, `dig`, `q` | What owners typically say, the follow-up question, the quantify question |
| `in`, `calc`, `ex` | The numbers to capture, how they become the cost line, worked-example numbers |
| `fix`, `out` | The kind of fix and the outcome, in plain words |
| `show`, `ba` | What to show on call 2, and the before/after steps |
| `pr` | Anonymised proof, only for work a pod has delivered |

## Next phase: accounts

When students need audits on every device without Move audit:

- Put Cloudflare Access in front (above). Every request then carries the member's email in the `Cf-Access-Authenticated-User-Email` header, so no login code is needed.
- Add a Cloudflare Worker with D1: `GET /api/audits` and `PUT /api/audits/:id`, keyed by that email.
- Hook it in where the pages save. Both `save()` functions in `index.html` and `present.html` are marked `To add accounts, send cur to your server here`. Load from the API at start-up, keep `localStorage` as the offline copy.
- Optional admin view for the customer success manager: read audits and handoff checklists before onboarding.
