# Team RTO

Office check-ins for the team, made for phones.

- **Page:** `index.html` on GitHub Pages (public, contains no personal data).
- **Data and rules:** a private Google Sheet with a small Apps Script (`apps-script/Code.gs`). All permission checks run there.

| Who | Can do |
|---|---|
| Member | Check in/out · add or fix **own** times · see own history · see the whole team's times and absences for a day (read-only) |
| Lead | All of the above, plus add, edit or remove members · add or fix anyone's times · reset a PIN · leave, sick days and holidays · monthly dashboard and CSV export · office rules |

**Login:** On the first visit you enter your phone number, the page says "Welcome, Eslam!", and you create a 4-digit PIN. After that you log in with phone + PIN. The phone stays signed in for 30 days.
**Defaults (set automatically, Ahmed can change them all in Team → Office rules):** office days Monday and Wednesday, start 10:30, late after 11:00 (30 min grace), leaving before 17:00 counts as left early, tech questions on Monday and Wednesday, and **check-in only at the office**: VHUB-2 within 500 m (VHUB-1, Dallah and Zayyan are preset for "work from another office" days; VHUB-1 starts on VHUB-2's pin until Ahmed sets its exact spot).

---

## Test locally first (no Google needed)
```
node dev/server.js
```
Open http://localhost:8080. The server also prints a `http://192.168.x.x:8080` address you can open on a phone on the same Wi-Fi. It runs the real `apps-script/Code.gs` against an in-memory stand-in for the Sheet, seeded from `Seed.gs`. Data is saved in `dev/data.json`, which git ignores. Delete that file to start over.

---

## One-time setup (about 10 minutes)

### 1. Google Sheet and backend
1. In Google Drive, create a new **Google Sheet**, for example "Team RTO data".
2. In the Sheet: **Extensions → Apps Script**.
3. Replace everything in `Code.gs` with the contents of [`apps-script/Code.gs`](apps-script/Code.gs).
4. Click **+ → Script**, name it `Seed`, and paste the contents of `apps-script/Seed.gs`. That file holds the real phone numbers. It is git-ignored and is not in the repo. Use `Seed.example.gs` as a template if you need to recreate it.
5. Click **+ → Script** again, name it `Questions`, and paste `apps-script/Questions.gs`. That's the weekly tech-question bank **with answers**, so it's git-ignored too. After setup, the questions live in the Sheet's **Questions** tab, where you can edit, reorder or add them. One is used per week, in row order.
6. Save. In the toolbar, pick the function **`setup`** and click **Run**.
   - Google asks for permission. Choose your account, then **Advanced → Go to … (unsafe)** → **Allow**. This warning appears because it is your own unpublished script.
   - The execution log should say `Members added: 12 … Questions added: 42`. The Sheet now has the tabs Members, Attendance, Exceptions, Sessions, Settings, Fives, Questions, Answers, Gifts, Rsvp, Guesses and Votes.
7. **Deploy → New deployment →** gear icon **→ Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** and copy the **Web app URL** (it ends with `/exec`).

### 2. The page
1. In `index.html`, paste the URL into the config line near the top of the script:
   ```js
   const API_URL = "https://script.google.com/macros/s/XXXX/exec";
   ```
2. Commit and push to GitHub.
3. On GitHub, go to the repo's **Settings → Pages → Build and deployment**. Set Source to "Deploy from a branch", branch to `main`, and folder to `/ (root)`, then click **Save**.
4. After a minute the app is live at **https://o-818-ourteam.github.io/team-rto/** (repo `O-818-OurTeam/team-rto`). Share this link with the team.
5. On a phone, use **Add to Home Screen** so it opens like an app. On iPhone: Share → Add to Home Screen. On Android Chrome: menu → Add to Home screen.

---

## Day to day

- **Someone forgot their PIN or is locked out:** the lead opens Team → **Reset PIN**. That person creates a new PIN at their next login.
- **The lead forgot their own PIN:** the Sheet owner clears the lead's `pinHash` cell in the **Members** tab.
- **Five wrong PINs** lock that number for 15 minutes.
- **Backups:** the data is the Google Sheet, so use File → Version history or File → Make a copy. You can share the Sheet with the lead as view-only if they want to see the raw data.
- **Absences before launch:** `setup` sets "Count absences from" to the launch day, so earlier Mondays and Wednesdays don't count as absent. The lead can change this date in Office rules.

## Changing the backend later
After you paste a new `Code.gs` into Apps Script, go to **Deploy → Manage deployments →** pencil icon **→ Version: New version → Deploy**. This keeps the same URL. If you click "New deployment" instead, you get a new URL and must paste it into `index.html` again. If a new version needs a new tab (for example Guesses, for the crowd guess), it is created automatically on the first request; you don't need to run setup() again.

You don't need to run `setup` again: on the first request after a new version, the backend labels any new Sheet columns and moves settings that are still at an **old default** to the new default (for example grace 15 → 30). Anything Ahmed changed is kept. (`setup` is still safe to re-run if you like.)

**Speed cache:** the backend keeps a copy of all tabs in Google's cache, so screens load without reading the Sheet every time. Typing in the Sheet clears that copy automatically. If you **delete or insert whole rows** by hand, run the **`refreshCache`** function once from the Apps Script editor (otherwise the copy refreshes by itself within 30 minutes).

**Check in without tapping:** opening the app inside the office circle checks you in by itself (with Undo). For fully hands-free check-in, each person can get a personal link in My history → ⚡ and let the phone open it on arriving and leaving (iPhone Shortcuts, Android MacroDroid). The link is a plain GET to the same Apps Script URL (`?k=…&t=in|out&lat=…&lng=…`), and the location rule applies to it just like in the app. The same URL with `?ics=1` serves the office-day reminder as a calendar file.

**Office location rule:** on by default (see Defaults). Ahmed can fix an office's spot in Team → Office rules by standing there and tapping **📍 I'm here now**. Phones only share their location over **https**, so it works on the GitHub Pages link; on a local `http://192.168…` test address it shows "location only works on the https link".

## Privacy notes
- Phone numbers live only in the private Sheet and in `Seed.gs`, which is never committed. Members never receive each other's numbers. Only the lead sees them.
- Location (only when the office rule is on) is sent with the check-in, compared with the office circle, and dropped. Only the office's own coordinates are stored (Settings tab). The phone's GPS can be faked, so this is a nudge, not proof.
- Each person's hands-free link key is stored in the Members tab (`autoKey`) and is never sent to other members. Anyone who has someone's link can check them in or out, so **Make new links** in the app replaces it.
- Birthdays are stored as day + month only. Birthday wishes are stored like high-fives (who → whom, which day).
- PINs are stored as salted SHA-256 hashes, together with a secret kept in the script's properties. They are never stored in plain text.
- Weak spot: on the very first visit, anyone who knows a teammate's number could set that teammate's PIN first. To make this unlikely, ask everyone to join on the same day. If it happens, the lead can reset that PIN.
