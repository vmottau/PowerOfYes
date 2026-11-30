# Enhancement ideas

A prioritized list of ideas for the Power of Yes volunteer app, based on what the app does today (end of November 2026). Ideas marked **(done)** or **Built** are already in the app; the rest are still ideas. Pick from the top of what's left when you're ready for the next round of work.

**Effort** is a rough guess for one round of building and testing:
**S** = an afternoon, **M** = a day or two, **L** = several days or needs an outside service.

**Value** is how much it helps the people using the app: volunteers, coordinators, and church admins.

## What the app already does
So the list doesn't repeat what's there: volunteers fill in their card online, see where they're scheduled, sign themselves up for open spots and shifts, join waitlists, press "Can't make it", get reminder emails and print their service hours, and can sign in with an email link or a password. Coordinators search the directory, type in or import paper cards, run one-time, weekly and big events with jobs and shifts, assign people, mark attendance, track service hours, keep follow-ups, print sign-in sheets, download spreadsheets and backups, and share a sign-up QR code. Admins invite coordinators (the app emails them the church's link), choose when reminders go out and set the church's look; the platform owner adds churches and edits each one's name, link and admins. Each church has its own link and its data is kept separate.

## Tier 1: Do next
These close the biggest gaps between "list of names" and "people actually show up".

| # | Idea | Why it matters | Value | Effort |
|---|---|---|---|---|
| 1 | **Volunteers sign up for open slots themselves** (done) | **Built.** Today a coordinator has to pick and assign every person. Let coordinators mark an event "open for sign-up" and let volunteers who chose that ministry claim a spot until it's full (the event already has a "needed" number). Biggest time-saver for coordinators. **Waitlist built too:** when it's full, volunteers join a waitlist and the next in line moves up and is emailed when a spot opens. | High | M |
| 2 | **Email reminders before an event** (done) | No-shows are the most common volunteer problem. Send each assigned volunteer a reminder 2 days before (time, place, notes), using the email sender already needed for sign-in (Brevo/Resend). Runs as a Supabase scheduled function. | High | M |
| 3 | **"Can't make it" button for volunteers** (done) | Volunteers can see where they're scheduled but can't back out, so coordinators find out on the day. A button on *My page* that frees the spot and alerts the coordinator. Pairs with #1 and #2. | High | S |
| 4 | **Message everyone in a ministry or on an event** (partly done) | **Partly built:** **Copy emails** on Volunteers and **Copy roster emails** on an event copy the addresses for a group email. Still to do: send the message from inside the app. Coordinators need to reach "all lectors" or "everyone on Saturday's fish fry". Start simple: a button that copies all the emails (or opens a pre-filled email) for the filtered list. No outside service needed. | High | S |
| 5 | **Export to spreadsheet (CSV)** | **Built.** Parish offices live in Excel. Download the directory (filtered by ministry) and event rosters. Also a safety net: the parish always has its own copy of the data. | Medium | S |
| 6 | **Printable rosters and sign-in sheets** | **Built.** Many events still run on paper on the day. A print-friendly roster with names, phones and a check-off column. | Medium | S |

## Tier 2: Soon
Make it easier to run month after month.

| # | Idea | Why it matters | Value | Effort |
|---|---|---|---|---|
| 6a | **Big events with jobs and time shifts** (done) | **Built.** One event like the church picnic holds jobs (raffle tickets, BBQ booth, cleanup), each with time shifts (12–3, 3–6, 6–9). Each shift has its own spots, sign-up, waitlist, roster and reminders. Simple events keep one list of volunteers. | High | M |
| 6b | **Copy an event to a new date** (done) | **Built.** Copy any event, with all its jobs and shifts but no volunteers, so next year's picnic takes a minute. | High | S |
| 7 | **Repeating events** (done) | **Built.** Weekly Mass ministries (lectors, ushers, Eucharistic ministers) mean creating the same event over and over. "Repeat every Sunday until…" plus "copy last week's roster". Each week is its own event with its own roster; edits and deletes can apply to "this and later weeks". | High | M |
| 8 | **Add to calendar** | A button on each scheduled event that downloads a calendar file (.ics) for Google, Apple or Outlook calendars. Later, a personal calendar feed that updates itself. | Medium | S |
| 9 | **Volunteer availability** | Let volunteers say which days/times they can serve ("weekday mornings", "not in July"), and show that when coordinators pick people. Cuts down on asking people who can't come. | Medium | M |
| 10 | **Reports: who served, how often** | Attendance by ministry and by season, most active volunteers, people who signed up but never served (great follow-up list). The data is already there from attendance marks. | Medium | M |
| 11 | **Service hours** (done) | **Built.** Each event has a **Service hours** field (left empty, it counts the length of the time, like "9:00 am – noon" = 3). Everyone marked Attended earns those hours; each shift of a big event counts its own hours. The **Service hours** page totals them per volunteer for any dates (school year, calendar year, all time), downloads a spreadsheet, and prints a one-page summary with lines for a coordinator to sign. Students see and print their own hours on their page. Confirmation students, NHS and scouts need this. | Medium | M |
| 12 | **Bulk import of paper cards** (done) | Typing cards one at a time is slow for the first big batch. Upload a spreadsheet (the parish types the cards into Excel once) and the app adds everyone, skipping duplicate emails. | High (once) | M |
| 13 | **Duplicate detection** | When someone types a paper card that matches an existing name or phone, warn before saving and offer to merge. Today only matching emails are linked. | Medium | S |
| 14 | **Text-message reminders (SMS)** | Many older parishioners read texts but not email. Same as #2 over SMS via Twilio. Costs a little per message, and needs opt-in consent. | High | L |

## Tier 3: Later
Good ideas once the basics are humming.

| # | Idea | Why it matters | Value | Effort |
|---|---|---|---|---|
| 15 | **Custom web address** | `volunteers.stmarys.org` instead of the github.io link. Mostly a DNS setting plus a small app change. | Medium | S |
| 16 | **Install on the phone home screen** | Make the site an installable app (a "PWA") so it opens like an app with the church's logo. | Medium | S |
| 17 | **Training and background checks** | Track "Safe Environment training done on…" and expiry dates for anyone working with children, with a warning when assigning someone who's expired. Important for youth ministries. | High for youth ministries | M |
| 18 | **Family sign-ups** | Let one person sign up their spouse or teens without separate emails. | Medium | M |
| 19 | **Spanish (and other languages)** | Many parishes are bilingual. Translate the screens and let each person pick a language. | Medium–High depending on parish | M |
| 20 | **Thank-you and milestone notes** | Automatic "Thank you for serving 10 times this year!" emails, and a "volunteers to thank" list for coordinators. | Low–Medium | S |
| 21 | **Public "help needed" page** | A page anyone with the church link can see listing events that still need people, to share in the bulletin or on social media. | Medium | S |
| 22 | **Coordinators limited to their ministries** | Large parishes may want the youth coordinator to see only youth volunteers. A per-ministry coordinator role. | Medium for big parishes | M |
| 23 | **Activity log** | Who changed what and when (roles, deletions). Helps admins when something goes missing. | Low | M |
| 24 | **Platform owner overview** | For you as owner: how many volunteers and events each church has, and which churches are active. | Low | S |
| 25 | **Sign-up QR code** (done) | **Built.** Coordinators and admins click **Sign-up QR code** (on Home, or Manage → People & roles) to get a QR code for the church's sign-up link. They can print it as a poster, download it as an image for the bulletin or slides, show it full screen on a TV or projector, share it from a phone, or email it. Scanning opens the church's sign-up page, where new volunteers sign up and returning ones sign in. The code holds only the public link, so it never signs anyone in by itself. Later: a code for one event that opens straight to that event's sign-up. | High | S |

## Housekeeping (not features, but worth doing)
- **Backups.** Supabase's free plan doesn't keep daily backups you can restore. A monthly download from **Manage → Backup** (built with #5) keeps the parish safe; a scheduled database dump would make it automatic.
- **Real email sender before launch.** Already in the README; it's also the foundation for #2 and #20.
- **Privacy note.** A short page saying what's stored and who can see it. Parishioners will ask.
- **Remove a volunteer's account on request.** A self-service "delete my card" button.

## Suggested order
Tiers 1 and 2's big items are built (sign-up, waitlist, reminders, "Can't make it", spreadsheets, printing, jobs and shifts, weekly events, service hours, import, QR code). From what's left:
1. Add to calendar (#8): small, and volunteers will notice it.
2. Reports: who served, how often (#10), using the attendance already marked.
3. Duplicate warning when typing a paper card (#13).
4. Text-message reminders (#14), once the parish is ready for a small monthly cost.
