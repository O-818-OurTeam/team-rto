# Team RTO – test script & FAQ

Use the test script once before launch. Use the rules and FAQ to answer the team's questions.

## Before you start (local testing)
- Start the test server with `node dev/server.js`. Open http://localhost:8080 on the PC, or the `http://192.168.x.x:8080` address it prints on a phone on the same Wi-Fi.
- To be a member and the lead at the same time, use two windows: a normal one and an **incognito/private** one. Each window stays signed in separately.
- All 12 real numbers are seeded, so you can log in as anyone. **Ahmed Ibrahim is the lead** (use his number from the team list).
- To start from zero, stop the server, delete `dev/data.json`, and start it again.

---

## A. Member test script

| # | Do this | You should see |
|---|---|---|
| A1 | Open the link and enter a number that is **not** on the team, e.g. 01000000000 | "This number isn't on the team list. Ask your team lead to add you." |
| A2 | Enter your number in any format: `010XXXXXXXX`, `+20 10 XXXXXXXX`, `+2010XXXXXXXX` | "Welcome, <your first name>!" and the **create PIN** screen. Clocky jumps |
| A3 | Type two different PINs | "The two PINs don't match." Clocky shakes |
| A4 | Type the same 4 digits twice → **Save PIN** | You land on **Today**. On an office day Clocky is asleep ("Zzz…"). On other days a banner says it isn't an office day |
| A5 | Tap **Check in** | Button changes to **Check out**, confetti, a greeting in the speech bubble, and your name on the team board shows "In since HH:MM" |
| A6 | Tap **Check out** | Clocky waves, then wears sunglasses. Status shows "10:32 – 17:40 · 7:08 h". Button becomes **Update check-out** (tapping it again replaces the departure time) |
| A7 | Tap **Forgot to tap? Set the time yourself**, enter Arrived 10:15 and Left 14:00 → **Save times** | Status shows 10:15 – 14:00. Clocky: "Time travel accepted ⏳ …" |
| A8 | Same form, but a time later than now | "That time hasn't happened yet 🙂" |
| A9 | Team board: tap **‹** | Moves to the previous office day (Mon/Wed) and shows everyone's times that day. **›** stops at today |
| A10 | Tap **Clocky** | Spins and tells a joke |
| A11 | **My history** → **‹ ›** months | Tiles (office days, late, avg arrival, avg hours) and a table of your days, newest first |
| A12 | In the table tap **Edit** on a day, change the times → **Save** | The table updates. Late days (after 10:45) show "Late", in your view only |
| A13 | **Add or fix a day**: pick a past date with no record, add times → **Save** | The day appears in the table. Future dates are refused |
| A14 | Same form: clear **both** times → **Save** | That day is deleted |
| A15 | **Leave & permissions**: Type "Permission from lead", pick a date, note "OK'd by Ahmed" → **Add** | It appears in the list under the form. A late arrival that day no longer counts as late |
| A16 | Same: Type "Annual leave", From–To over a few days → **Add** | Those days show "Annual leave" on the team board and are not counted as absent |
| A17 | Tap **Delete**, then **Confirm delete** on your entry | It's removed (two taps so it can't happen by accident) |
| A18 | Close the browser and open the link again | Still signed in (for 30 days on that phone/browser) |
| A19 | **Log out** (top right) | Back to login, with your number already filled in |
| A20 | Log in with a wrong PIN | "Wrong PIN. 4 tries left." After 5 wrong tries: locked for 15 minutes |
| A21 | Try `#dashboard` or `#team` at the end of the address | You're sent back to Today, because members don't have these tabs |

## B. Lead test script (log in with Ahmed's number)

| # | Do this | You should see |
|---|---|---|
| B1 | Log in | Four tabs: **Today, My history, Dashboard, Team** |
| B2 | **Today** board | Same as a member's, plus **late** tags, amber dots for late arrivals, and "Absent" (members see "Not in") |
| B3 | **Dashboard** → **‹ ›** months | Tiles: Attendance %, On time %, Avg arrival, Avg departure, Avg hours, Absences |
| B4 | **Office days** grid | One row per person and one column per Monday/Wednesday. Colors follow the legend. On a computer, hover a square for the times |
| B5 | **Per person** table | Present, attendance %, late, avg times, left early, no check-out, absent, leave, sick, remote. Amber = 3+ late, 2+ absent, or any missing check-out |
| B6 | **Add or fix someone's day**: pick a member and a date, enter times → **Save times** | It shows in the grid and table, and on that person's history |
| B7 | **Leave, sick days & holidays**: Who "Everyone", Type "Public holiday", a date → **Add** | That day is hatched for everyone and nobody is counted absent |
| B8 | Same list: an entry a member added themselves | It shows "· added by Name". The lead can delete it |
| B9 | **Export month (CSV)** | Downloads `attendance-YYYY-MM.csv` (opens in Excel). It has a summary per person, then every day |
| B10 | **Team** list | Each person with phone and status: *Not joined yet* / *PIN set* / *Locked (wrong PINs)* |
| B11 | **Add a member**: name, phone, role → **Add member** | They appear in the list and can log in with that number right away |
| B12 | **Edit** someone → change name/phone/role → **Save changes** | Updated |
| B13 | **Reset PIN** → **Confirm reset** on someone with a PIN | They're signed out everywhere and create a new PIN at their next login |
| B14 | **Remove** → **Confirm remove** | They can't log in anymore. Their past records are kept |
| B15 | Try to remove yourself / reset your own PIN / make yourself a member | Not allowed (no buttons, or an error) |
| B16 | **Office rules**: change start, grace, "Leave from", "Count absences from", office days → **Save rules** | The hint line updates ("Late after 10:45…"). Dashboard numbers are recalculated |

## C. Fun features: member test script

| # | Do this | You should see |
|---|---|---|
| C1 | After checking in, under **"How are you feeling today?"** tap a mood: ☕ need coffee · 🚀 let's go · 🧟 zombie mode · 🚗 traffic survivor | Clocky reacts, and the emoji appears next to your name on the team board. Tap it again to clear it. It's just for fun; nothing is scored |
| C2 | Tap **👋** next to a teammate who is in today | Clocky: "High-five sent". The button becomes 🙌 (one high-five per person per day) |
| C3 | Log in as that teammate | Clocky: "👋 Eslam high-fived you!" with confetti. It shows only once |
| C4 | Tap **🎲 Need an excuse?** | A silly random excuse in Clocky's bubble. Nothing is saved, it's just for laughs |
| C5 | Tap **Forgot to tap?** or open My history → Add or fix a day | The verse card: ﴿ أَلَمْ يَعْلَم بِأَنَّ ٱللَّهَ يَرَىٰ ﴾ "Does he not know that Allah sees?" (Al-ʿAlaq 96:14) |
| C6 | Tap the **🔇** button in the top corner of Clocky's card | It becomes 🔔. Check-in/out now plays a chime (and vibrates on Android). Off by default |
| C7 | Tap Clocky | Spins and tells a joke. On iPhone, the first tap asks to allow motion, so Clocky can tilt as you move the phone |
| C8 | Look at Clocky's card at different times of day | The background follows the sky: sunrise, day, sunset, night with stars and a moon |
| C9 | On a question day (Wednesday by default): the **"🧠 Tech question of the day"** card on Today | A topic chip, a question and 4 options. Tap **📖 New to …? Read this first** for a plain-words intro to the topic (it doesn't give the answer away). **One try only.** After answering: ✅/❌, an explanation, a **💬 For the meeting** prompt and **🔗 Further reading** links. On other days it shows the date of the next question |
| C9b | **🍳 Breakfast & ☕ coffee on the roof** card on Today: tap **I'm in** / **I'm out** | Your name (and avatar) shows under Breakfast or Coffee, with a count, so everyone (and whoever orders breakfast) knows who's joining. On a non-office day it's for the next office day |
| C10 | Under your status | "🔥 N office days in a row" and "☕ Coffee quest: on track" |
| C11 | **My history** → **🎁 RTO Wrapped → Open** | A story-style recap of the month: your office days, signature arrival time, top mood, high-fives, quiz score, team full-house days, coffee quest. Tap right/left, ✕ to close |
| C12 | **My history** → **Your avatar** → tap an emoji | The emoji shows next to your name on the team board. Tap it again to remove it |
| C13 | First visit with PIN 1234 or 0000 | It's saved, with a toast: "Bold PIN choice. Hackers love that one 😅" |
| C14 | Type a wrong PIN | The error comes with a joke ("🕵️ Nice try, Sherlock.") |
| C15 | No birthday saved yet: Today shows **"🎂 Add your birthday…"**. Tap **Add it** (or ✕ to hide it) | Opens My history → **🎂 Your birthday**. Pick day + month (no year) → **Save birthday**. Impossible dates like 30 Feb are refused. **Remove** clears it |
| C16 | A teammate's birthday is in the next 7 days | Today shows "🎈 Birthday coming up: Omar (Wed 2 Dec)" |
| C16b | On a teammate's birthday | Today shows **"🎂 It's Bassant's birthday today!"** with **🎉 Send wishes** (once per person; it becomes "Wishes sent"). A cake shows next to their name on the board |
| C16c | Open the app on your own birthday | Party hat + double confetti, and Clocky says who wished you ("🎂 Omar & Tarek wished you a happy birthday!"). The card keeps the count for the day |
| C17 | Open Today before checking in (the office rule is **on by default**) | The first time, the button says **📍 Share my location to check in**; tap it and allow. Away from the office: **🔒 Check in at the office** (disabled) with "You're about 4.2 km from VHUB-2". Walk in and it unlocks by itself: "📍 You're at VHUB-2" → **Check in** |
| C17b | Stand in another office (VHUB-1, Dallah, Zayyan) | "You're at Dallah, but your office today is VHUB-2" + **🏢 I'm working from Dallah today**. One tap adds the entry for today and unlocks check-in. Your name on the team board shows "🏢 Dallah". For several days ahead: My history → Leave & permissions → **Work from another office** → pick the office |
| C18 | *(rule on)* Block location in the browser | Button stays locked with "Location is blocked… allow it in the site settings" and a **Try again** link |
| C19 | Open the app inside the office circle, not checked in yet | It checks you in **by itself**: "✨ Checked you in automatically at 10:12. **Undo**". Undo removes it and it won't happen again that day on this phone. Switch it off in My history → **⚡ Check in without tapping** |
| C20 | My history → ⚡ → **📅 Office-day reminder** → Google Calendar or iPhone / Outlook | A repeating event on the office days (Mon & Wed, 10:30) with an alert and a link to the app. Adding it again on iPhone/Outlook updates the same event |
| C21 | My history → ⚡ → **Show my links**, then set up the phone automation (steps for iPhone Shortcuts and Android MacroDroid are right there) | Arriving: the phone shows "✅ Checked in at 09:52". Leaving: "👋 Checked out at 17:20". Coming back after leaving: "👋 Welcome back!" and the check-out is cleared. Away from the office the link says how far you are and doesn't check you in. **Make new links** turns the old ones off |

## D. Fun features: lead test script

| # | Do this | You should see |
|---|---|---|
| D1 | **Team → Edit** someone → **Birthday** → Save (members can also set their own in My history) | "🎂 date" in their row. On the day itself: a "🎂 Happy birthday" banner for everyone, a cake next to their name, and a party hat on Clocky plus double confetti for them |
| D2 | **Today** on the question day | The lead sees the correct answer straight away (green) to run the discussion. The lead isn't in the coffee race |
| D3 | **Dashboard → ☕ Coffee champions** | Everyone with "Office x/y · Quiz x/y". Champions are on top with ☕ |
| D4 | Tap **Mark coffee given** on a champion | It becomes "Given ✓ (undo)". The member's Wrapped then says "Enjoy your coffee!" |
| D5 | **Team → Office rules → Tech question days** | Tick one or more days (e.g. Mon & Wed). Each ticked day gets its own question. Untick all to switch the questions off |
| D7 | **Team → Office rules → Check-in only at the office** (on by default) | **Main office** (VHUB-2), **Circle** (500 m) and the 4 offices, each with its location and **Check it on Google Maps ↗**. To fix a location: stand there and tap **📍 I'm here now**, or paste coordinates / a Google Maps link / 30°04'57.7"N 31°01'21.9"E. **+ Add office** / ✕ to add or remove. Untick to switch the rule off |
| D8 | **Dashboard → ☕ Coffee champions** with 2+ champions | Instead of single buttons: **🎡 Spin the wheel (N champions)**. Spin → it lands on one name → **☕ Give the coffee to …**. Afterwards: "🎡 The wheel picked …". Undo with "Given ✓ (undo)" if needed |
| D6 | Google Sheet → **Questions** tab | Edit, reorder or add questions: topic, question, a–d, answer letter, explanation, meeting prompt, **intro** (plain-words background shown before answering) and **link** (one or more URLs separated by spaces, shown after answering). One question per question day, in row order |

## Automatic, nothing to do

- **Seasons for Clocky:**
  - 🌙 Ramadan: a lantern, and an iftar countdown for Cairo (approximate)
  - 🎉 Eid al-Fitr / 🐑 Eid al-Adha: a balloon and "Eid Mubarak"
  - 🥚 Sham El Nessim: a colored egg
  - 🎆 New Year: a party hat
  - 😎 Summer (Jun–Aug): sunglasses
  - 🧣 Winter (Dec–Feb): a scarf

  Islamic dates come from the phone's Umm al-Qura calendar, so they can be a day off from the official announcement.
- **Clocky's wardrobe:** the team unlocks hats together with **full-house days**, meaning days where everyone came in or was on leave/remote. The hats are a Tarboosh at 1, 👑 Crown at 3, 👨‍🍳 Chef hat at 6 and 🧙 Wizard hat at 10. The progress line is under the team board.
- **🏖️ Healthy team:** when everyone who came in has left by 18:00, the team board says "Everyone went home before 6".
- **☀️ Early bird:** the first person in each day.

---

## The rules (how the app decides)

- **Office days:** Monday and Wednesday. The lead can change them.
- **Late:** checked in after **10:30 + 30 min grace = 11:00** on an office day, unless that day has a *Permission* entry.
- **Left early:** checked out before **17:00** on an office day, without a *Permission* entry.
- **Absent:** an office day in the past with no check-in and no leave, sick, remote or holiday entry. Days before "Count absences from" (the launch day) never count.
- **Remote work / business trip:** counts as present.
- **Coming in on a non-office day:** counts as a bonus day. It's never late and never absent.
- **Office location rule (on by default):** checking in, and typing today's arrival time by hand, need the phone's location inside the circle (500 m) around **your office for that day**: VHUB-2, unless you added "Work from another office" (VHUB-1, Dallah or Zayyan). Up to 150 m of GPS inaccuracy is forgiven. Checking out, fixing past days, and the lead adding times for someone else aren't location-checked. The location is compared, never saved.
- **Check-in/out button times** come from the server (Cairo time), not the phone's clock. Times typed by hand are saved as typed, but can't be in the future.
- **Streak:** office days in a row with a check-in. Leave, sick, remote and holidays don't break it, and today doesn't count until you check in.
- **Coffee champion** (per month, lead excluded): checked in **and out** on **every** office day of the month (excused days don't count against you; a forgotten check-out does) **and** answered **every** tech question correctly. If you were on leave that day, a missed question doesn't count. **Several champions → one coffee:** Ahmed spins the wheel and it picks the winner.
- **Tech question:** one per question day (**Monday and Wednesday** by default; the lead can change the days). It can only be answered that day, with one try. The 42 starter questions were written by Claude (AI) for this team and live in the Sheet's Questions tab. Nothing is generated live.
- **Breakfast & roof coffee sign-ups:** for today on office days, otherwise for the next office day. Anyone can join or leave; everyone sees who's in.

## Who sees what

| | Member | Lead |
|---|---|---|
| Own check-ins, history, late count | ✅ | ✅ |
| Everyone's times **for one day** (team board) | ✅ | ✅ |
| Other people's full history | ❌ | ✅ |
| "Late" / "Absent" labels on others | ❌ (shows "Not in") | ✅ |
| Other people's phone numbers | ❌ | ✅ |
| Notes on other people's leave | ❌ (only the type) | ✅ |
| Edit others' times, add/remove members, rules | ❌ | ✅ |
| Moods, avatars, birthdays (🎂 on the day), early bird | ✅ | ✅ |
| Who answered the question right or wrong | ❌ (only "N answered · N right") | ✅ (in the coffee list) |
| The question's answer before answering | ❌ | ✅ |
| Coffee champions list | ❌ (only your own quest) | ✅ |

---

## FAQ (what the team will ask)

**"I forgot to check in / out."**
On Today, use *Forgot to tap? Set the time yourself*. For an older day, use My history → *Add or fix a day* (or tap **Edit** on that row).

**"I forgot my PIN" / "It says I'm locked."**
A lock clears by itself after 15 minutes. For a forgotten PIN, ask Ahmed: Team → **Reset PIN**. Then you set a new one at your next login.

**"Someone else set my PIN before I joined."**
Ask Ahmed to **Reset PIN**, then create your own.

**"I got a new phone / use another browser."**
Open the link and log in with your phone number + PIN. Nothing is stored on the old phone that you need.

**"I changed my number."**
Ask Ahmed: Team → **Edit** → new phone. Your PIN and history stay the same.

**"Can others see when I'm late?"**
No. Teammates only see what time you came in. "Late" is visible only to you (in your history) and to the lead.

**"Does it track my location?"**
No tracking. With *Check-in only at the office* (on by default), the app asks the phone where it is **only on the Today screen, only until you check in**, and only compares it with the office circle. The location is never saved or shown to anyone, and the app stops asking once you've checked in. If the rule is off, it never asks.

**"The check-in button is locked but I'm in the office."**
GPS is weak inside buildings. Wait a few seconds or step near a window. It unlocks by itself as soon as the phone's location lands in the circle. If it says location is blocked, allow it in the browser's site settings (🔒 / ⓘ next to the address) and tap **Try again**. Still stuck: ask Ahmed to add your check-in (Team) or to make the circle bigger.

**"I'm working from Dallah / Zayyan / VHUB-1 today."**
Open Today there: tap **🏢 I'm working from Dallah today**, then Check in. Planning ahead? My history → Leave & permissions → **Work from another office** → pick the office and the dates.

**"Can it check me in without opening the app?"**
Yes, two ways (My history → **⚡ Check in without tapping**):
- Just open the app when you arrive: it checks you in by itself (with Undo).
- Fully hands-free: your phone's automation app opens your personal link when you arrive and leave. iPhone: the built-in **Shortcuts** app. Android: the free **MacroDroid** app. The steps are in the app; it takes about 3 minutes once. Keep the links private, and tap **Make new links** if one leaks.

**"Can I get a reminder on office days?"**
My history → ⚡ → **📅 Office-day reminder** → Google Calendar or iPhone / Outlook. It repeats every office day at the start time.

**"Location says it only works on the https link."**
Use the real app link (https://o-818-ourteam.github.io/team-rto/), not a local test address.

**"How do I add my birthday?"**
My history → **🎂 Your birthday** → day + month → Save. No year needed. The team sees a "coming up" note a week before and a 🎂 on the day.

**"I had permission to come late / I'm on leave."**
Add it yourself under My history → **Leave & permissions** (note who OK'd it), or ask Ahmed to add it. Then that day isn't counted as late or absent.

**"Can I see my teammates' history?"**
No. You can see one day at a time on the team board (who came in and when), not anyone's full history.

**"How do I put it on my home screen?"**
iPhone (Safari): Share → *Add to Home Screen*. Android (Chrome): ⋮ menu → *Add to Home screen* / *Install app*.

**"I missed the Monday/Wednesday question / I was on leave."**
If you were on leave, sick or remote that day, it doesn't count against your coffee quest. Otherwise an unanswered question counts as not correct. The question can only be answered on its day.

**"Can people see that I got the question wrong?"**
No. Teammates only see totals ("7 answered · 5 got it right"). Only the lead sees per-person scores, for the coffee.

**"How do I win the coffee?"**
Check in **and out** every office day of the month (leave and permissions are fine) and get every tech question right. Track it under your status ("☕ Coffee quest") or in My history. If more than one person makes it, Ahmed spins the 🎡 wheel and one wins the coffee.

**"What are the 4 buttons under Check out?"**
That's your mood for the day (☕ 🚀 🧟 🚗). It shows next to your name on the team board, just for fun. Nothing is scored.

**"I don't know the topic of today's question."**
Tap **📖 New to …? Read this first** above the options for a short beginner explanation. After you answer, **🔗 Further reading** has links to learn more.

**"How do I say I'm joining breakfast / coffee on the roof?"**
On Today, in the **🍳 Breakfast & ☕ coffee on the roof** card, tap **I'm in**. Tap **I'm out** if plans change.

**"Can I use it in Arabic?" / "How do I get dark mode?"**
Tap **ع** at the top to switch to Arabic. The whole app, Clocky and error messages switch, and the layout goes right-to-left. Tap **EN** to go back. The **🌙 / ☀️** button switches between dark and light. Until you tap it, the app follows your phone's setting. Both choices are remembered on that phone. The tech questions themselves stay in English, since the terms are English anyway.

**"How do I turn off the sounds?"**
Sounds are off by default. The 🔔/🔇 button on Clocky's card toggles them, on that phone only.

**"The lead forgot his PIN."**
The Google Sheet owner clears Ahmed's `pinHash` cell in the **Members** tab. He then sets a new PIN at his next login.
