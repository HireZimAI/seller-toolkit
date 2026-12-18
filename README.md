# Seller toolkit

Browser tools for academy students who sell AI services and hand delivery to a pod.

| Page | Who sees it | What it does |
| --- | --- | --- |
| `index.html` (`/`): Seller toolkit | The student | Home dashboard (audits, next step, recent clients); My audits; the audit page with five steps: run the mini audit, read it back, lead with one fix, present on call 2, hand off to the pod; Call coach (`#coach`, scoring not connected yet: shows a sample result); Project size (`#pricing`): an approximate guide to how many of the client's projects a pod usually runs at once |
| `present.html` (`/present`): Call-2 presentation | The client, screen-shared on call 2 | Builds a deck from the saved audit: what we heard, one fix per slide with a demo or before/after and anonymised proof, where to start, pricing options, next steps |
| `cards.html` (`/cards`): Pattern cards | Lesson handout (not linked from the tool) | One card per problem pattern, with the questions to ask and what to show |
| `signin.html` (`/signin`) | Members | Email sign-in link, and the not-a-member screen |
| `verify.html` (`/verify`) | Members | Where the emailed link lands. One button press signs in |
| `admin.html` (`/admin`) | The coaching team | Add or remove members. Review each student's audits |

`patterns.js` is the single source of truth for the 17 problem patterns. `store.js` saves audits for the companion and the presentation. `server.js` serves the pages and runs sign-in, audit sync and the admin view.

## Run it locally

```bash
npm install
npm start
```

Open http://localhost:3000. Locally the server keeps data in `data/dev-db.json` (not committed) and shows the sign-in link on screen instead of emailing it. Set `ADMIN_EMAILS` to sign in as an admin, for example `ADMIN_EMAILS=you@example.com npm start`.

## Deploy to Railway

The `web` service deploys from `main` and runs `npm start`.

1. In the project, add a **PostgreSQL** database. On the `web` service, add the variable `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`.
2. Create an account at an email provider. The server sends through **Resend**: verify your sending domain there, create an API key.
3. Set these variables on the `web` service:

| Variable | Example | What it does |
| --- | --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | Where members, sessions and audits are kept |
| `RESEND_API_KEY` | (from Resend) | Sends the sign-in emails. Never commit it |
| `EMAIL_FROM` | `Seller toolkit <login@yourdomain.com>` | Sender of the sign-in emails, on the domain verified in Resend |
| `ADMIN_EMAILS` | `you@yourdomain.com, coach@yourdomain.com` | Always admins. They can't be removed in the admin view |
| `PROGRAM_URL` | `https://...` | Where the not-a-member screen sends people (must start with https://) |
| `AUTH_REQUIRED` | `true` | Every page needs sign-in. Leave unset while piloting: sign-in is then optional |
| `PUBLIC_URL` | `https://tools.yourdomain.com` | Base of the sign-in link. Defaults to Railway's domain. Set it when you add a custom domain |
| `APP_NAME` | `Seller toolkit` | Name used in the sign-in email |

Until `DATABASE_URL`, `RESEND_API_KEY` and `EMAIL_FROM` are all set, accounts stay off and every page saves in the browser only, as before. The deploy log says which mode it is in.

Custom domain: Settings, Networking, Custom domain, then add the CNAME record Railway shows. Then set `PUBLIC_URL`.

## Members and the admin view

- Only emails on the member list can sign in. Anyone else sees the not-a-member screen with a link to `PROGRAM_URL`.
- Admins add members at `/admin`: paste emails, one per line. Removing a member signs them out everywhere; their audits are kept and they come back if you restore them.
- The admin view shows each student's audits: the problems flagged and agreed, the first fix, pricing, and handoff checklist progress, with the owner's words and numbers.
- Keep the list in step with Heartbeat by hand for now. Heartbeat's API (Grow and Scale plans) could automate it later.

## Single-file copies (Go High Level, Cloudflare Pages)

```bash
node build.mjs
```

This writes `dist/index.html`, `dist/present.html` and `dist/cards.html`, with `patterns.js` and `store.js` inlined. These copies have no sign-in or admin view: audits save in each browser only. To point the links between pages at other URLs, create `links.json` first:

```json
{"index.html": "/companion", "present.html": "/presentation", "cards.html": "/pattern-cards"}
```

All pages must be on the same domain: the browser keeps audits per domain. Re-run `node build.mjs` after every change. `dist/` is committed so a non-developer can copy the files.

## Data and privacy

- Signed out: audits save in the browser only (`localStorage`).
- Signed in: audits save in the browser and sync to the member's account, so they open on any device. Audits made while signed out move into the account at first sign-in. Signing out removes the account's copies from that browser.
- Admins can read every student's audits. The sign-in page tells students this.
- Sign-in links work once, for 15 minutes. Only a hash of each link and session is stored. Sessions last 30 days in an HttpOnly cookie.
- **Share** (audit header) copies an audit as a message to paste on another device or send to a teammate. It holds the business owner's words and numbers, so students should share it only with themselves or their team.

## Project size guide

The tool gives no price and no time. It sizes each agreed problem as small, medium or large, then shows which ones a pod usually starts together. Change the numbers in `SIZES`, `PSIZE` and `PODS` in `index.html`.

- Sizes count as small 1, medium 2, large 4. A part-time pod usually carries 3 points at once, about 2 projects. A full-time pod usually carries 6, about 3, often one large build with smaller ones in between.
- These come from completed 3DX projects: past pods ran small builds, voice agents included, in about a week of build work. Most calendar time was spent waiting on the client.
- It is a guide for the student only. The pod confirms what runs at once in the 3DX after hire. Time spent waiting on the client does not count against the pod.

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
