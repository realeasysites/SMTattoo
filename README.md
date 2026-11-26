# Selena Maria Tattoos website

Built on the Real Easy Sites **Workbench** template, "cathedral" theme in black and red, with her own house-sign art and wordmark. Built by [Real Easy Sites](https://getrealeasysites.com).

Replaces GlossGenius: clients request a tattoo, pick an open time from her real calendar, and Selena confirms by text. No app, no client accounts.

## What's in it

- **Pages:** `/` home, `/book` request a tattoo, `/work` portfolio + flash, `/weddings`, `/events` (distilleries, businesses, private parties), `/expos` (live countdowns + past appearances).
- **Booking (`/book`):** service or flash design → placement, size, black & grey / color, idea, up to 5 reference photos (shrunk on the phone before upload) → month calendar with only truly open times → name + mobile (email optional) → 18+ and cash/cancellation checkboxes. Requests never block a time; only appointments she schedules do.
- **Open times** = her weekly hours (dashboard) − blocked days − scheduled appointments − anything busy on her Google Calendar. Away days show the right location to clients.
- **Dashboard (`/admin`)**, password only, installable to the phone home screen:
  - Clients & requests: New → Designing → Approved → Booked → Tattooed → Healing → Finished (+ Turned down / Cancelled). Reference/progress/finished photos, private notes, past visits.
  - "Book it" puts the appointment on her Google Calendar and gives a one-tap **confirmation text** (her phone's Messages app, prefilled). Aftercare and 4-week follow-up texts too, plus a "4-week follow-ups" list.
  - Event inquiries (weddings + business), portfolio + flash uploads (flash can be marked claimed), weekly hours, days off / away days, expos, every price and package, site banner, books open/closed, text templates.
- **Two logins, enforced on the server:**
  - `ADMIN_PASSWORD` = Selena (everything)
  - `STAFF_PASSWORD` = her husband / studio manager: sees schedule, projects, notes and photos; can add clients by name and move projects along. Never receives client phone numbers or emails, can't see inquiries, prices or settings, and can't cancel, turn down, move a booking or delete.
- Starter portfolio (`seed/work`) is loaded into the gallery on first start only. After that the gallery is hers.
- Footer credit links getrealeasysites.com. OG image = her wordmark.

## Environment (Render)

| Variable | What it does |
|---|---|
| `ADMIN_PASSWORD` | Selena's dashboard password. Login is off until set. |
| `STAFF_PASSWORD` | Second login (optional). Remove it to turn that login off. |
| `SESSION_SECRET` | Long random string that signs login cookies. |
| `DATA_DIR` | Where the database + photos live. **Point at a Render disk** (e.g. `/var/data`) or everything resets on each deploy/restart. |
| `GOOGLE_CALENDAR_ID` | Her calendar ID (usually her Gmail address). |
| `GOOGLE_SERVICE_ACCOUNT` | Service account JSON key (whole file, or base64 of it). She shares her calendar with the service account email ("Make changes to events"). |
| `SMTP_USER`, `SMTP_PASS` | Her Gmail + a Gmail app password. Sends her new-request alerts and confirmations to clients who left an email. |
| `NOTIFY_EMAIL` | Where alerts go (defaults to `SMTP_USER`). |
| `SITE_URL` | e.g. `https://selenamariatattoos.com` (links in emails/texts, canonical tags). |
| `CANONICAL_HOST` | e.g. `selenamariatattoos.com`, redirects the onrender.com address once the domain is pointed. |
| `TIMEZONE` | Defaults to `America/New_York`. |

### Google Calendar setup (one time, ~5 min)
1. In Google Cloud: create a project → enable **Google Calendar API** → create a **service account** → Keys → Add key → JSON.
2. Paste the JSON into `GOOGLE_SERVICE_ACCOUNT` and her Gmail into `GOOGLE_CALENDAR_ID`.
3. Selena: Google Calendar → Settings → her calendar → *Share with specific people* → add the service account email → **Make changes to events**.
4. Dashboard → Settings shows "Connected".

## Run locally
```
npm install
ADMIN_PASSWORD=test STAFF_PASSWORD=test2 npm start
```
Node 20 (pinned in `engines`).
