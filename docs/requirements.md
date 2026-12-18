# English Games – Business and Functional Requirements

| | |
|---|---|
| **Document status** | DRAFT for review – not yet approved by the product owner |
| **System version described** | 1.4.0 (December 2026) |
| **Document type** | Requirements specification written after implementation (reverse documentation) |
| **Sources** | Working agreements in `CLAUDE.md`, `README.md`, the parents' note, the database migrations, the game, teacher panel and automated tests in this repository |
| **Owner** | Product owner / business analyst |

> **How to read this document.** The product was built iteratively with an AI coding agent. Requirements were agreed in conversation and recorded as working rules (`CLAUDE.md`), then implemented and tested. This document puts them in one structured, traceable place. Every requirement carries a status – **Implemented** (verified in code or tests), **Partly implemented** or **Planned** – and a source. Anything I could not confirm from the repository is listed in section 12 for the product owner to decide.

---

## 1. Purpose and scope

### 1.1 Business problem
A private English teacher needs learners to practise the content of a specific textbook unit between lessons in a way that children and teenagers actually want to repeat, and needs to see afterwards **what each learner got wrong** so the next lesson can target it. Paper exercises give no feedback to the teacher, and generic games are not tied to the textbook content.

### 1.2 Business goals

| ID | Goal | How success is seen |
|---|---|---|
| G1 | Learners repeat textbook content voluntarily | Learners return to levels, replay for more stars, spend coins in the shop |
| G2 | Teacher knows what to repeat in the next lesson | Teacher sees best result per level and the most-missed questions per learner |
| G3 | Minimal personal data about children | Only a nickname is stored; no real name, email, age, location or photo |
| G4 | Run at almost no cost and with little maintenance | Free-tier hosting and database; nightly backup and keep-alive run automatically |
| G5 | Teaching content can grow beyond one unit | Content is stored as materials with permanent question numbers; groups, lessons and assignments exist in the database |

### 1.3 In scope
Learner game "Hero Flight" (Unit 3 *My future job*), learner login and progress, scoring, shop and leaderboard, teacher panel for accounts and results, parents' information page, data protection, backup, test and release process.

### 1.4 Out of scope (current release)
Free self-registration, payments, advertising or third-party tracking, multi-teacher / school administration, native mobile apps, and games other than Hero Flight (planned – section 11).

---

## 2. Stakeholders and roles

| Role | Description | Main interest |
|---|---|---|
| **Learner** | Child or teenager (roughly B1 level), plays on a tablet, phone or computer | Fun, progress, rewards |
| **Teacher** | The product owner; creates accounts and reads results | Accurate results, little admin effort |
| **Parent** | Does not log in; reads the parents' page | Knows what is stored, who sees it and when it is deleted |
| **Developer (AI agent)** | Implements approved changes through Pull Requests | Clear, testable requirements |

---

## 3. Process overview

```mermaid
flowchart TD
    A[Teacher creates learner account with nickname] --> B[System generates secret code, shown once]
    B --> C[Teacher gives nickname and code to learner]
    C --> D[Learner signs in]
    D --> E[Learner chooses a level on the map]
    E --> F[Learner plays: match, flight questions, ordering, 5 penalty kicks]
    F --> G[Server checks and records the result, calculates stars, XP, coins]
    G --> H{More to do?}
    H -->|Replay or next level| E
    H -->|Spend coins| I[Shop and personal style]
    G --> J[Teacher panel: best result per level and most-missed questions]
    J --> K[Teacher prepares the next lesson]
```

---

## 4. Functional requirements

Priority uses MoSCoW (Must / Should / Could). Source files are given relative to the repository root.

### 4.1 Accounts and access

| ID | Requirement | Priority | Status | Source |
|---|---|---|---|---|
| FR-01 | Only the teacher can create learner accounts. A learner chooses no password and there is no free registration. | Must | Implemented | `supabase/functions/manage-students`, README |
| FR-02 | A learner nickname is 2–20 characters (letters, digits, space, `_`, `.`, `-`) and unique regardless of upper/lower case. A taken nickname gives a clear message. | Must | Implemented | `manage-students`, `teacher/teacher.js` |
| FR-03 | The system generates a secret code in the form *word-NNNN* (for example `tiger-1234`) for each new learner. The code is shown to the teacher **once**; the panel offers a ready message to copy for the learner. | Must | Implemented | `manage-students`, `teacher/teacher.js` |
| FR-04 | The teacher can issue a new code for a learner who lost it; the old code stops working. | Must | Implemented | `manage-students` (`reset`) |
| FR-05 | A learner signs in with nickname and code and can continue from any device. A wrong nickname or code and a lost connection give different, understandable messages. | Must | Implemented | `shared/db.js`, `games/hero-flight/ui.json` |
| FR-06 | The teacher signs in with email and password. An account without teacher rights is refused. | Must | Implemented | `teacher/teacher.js`, `is_teacher()` |
| FR-07 | The teacher can change her password. The new password has at least 12 characters, matches its repetition and differs from the current one. | Should | Implemented | `teacher/teacher.js` |
| FR-08 | The teacher can delete a learner account together with all results. Deletion needs a second confirming click within 4 seconds. | Must | Implemented | `manage-students` (`delete`), `teacher/teacher.js` |
| FR-09 | The system lists learners with no play, lesson or task for 12 months so the teacher can delete them. Deletion is never automatic. | Should | Partly implemented – database function exists, panel screen planned | `teacher_inactive_students()`, parents' page |

### 4.2 Game – Hero Flight

| ID | Requirement | Priority | Status | Source |
|---|---|---|---|---|
| FR-10 | After login the learner sees a map of 10 levels, each with a topic. For each level the best result (percentage, stars, number of attempts) is shown. | Must | Implemented | `games/hero-flight`, `get_state()` |
| FR-10a | Levels are not locked: a learner can open any level without finishing the previous one. | Should | Implemented | `tests/e2e/game.spec.js` |
| FR-11 | Each level shows a short theory introduction ("what we will practise"), with a Bulgarian translation the learner can switch on. | Should | Implemented | `content.json` (`intro`, `intro_tr`) |
| FR-12 | A level run has four parts: matching tasks, flight questions (multiple choice, true/false, listen, sound), ordering tasks and **5 penalty kicks**. | Must | Implemented | `startRun()` in `game.js` |
| FR-13 | The learner has 3 hearts. A wrong gate in the flight costs one heart; at zero hearts the run ends as failed. After a wrong answer the learner can retry while hearts remain. | Must | Implemented | `game.js` |
| FR-14 | The learner can skip a task and return to it. At the end the game lists the skipped tasks and offers to go back or finish. | Should | Implemented | `finishPrompt()` |
| FR-15 | Questions can be read aloud (British English; Bulgarian text in a Bulgarian voice when the device has one). Sound effects accompany results. | Should | Implemented | `speak()`, `sfx()` |
| FR-16 | The last level (10) is a **boss level** that mixes in 6 randomly chosen questions from levels 1–9. | Should | Implemented | `startRun()`, `content.json` |
| FR-17 | The flight speed can be set to slow, normal or fast; the choice is remembered on the account. | Should | Implemented | `set_prefs()` |
| FR-18 | The game works on tablet, phone and desktop and can be paused. | Must | Implemented | `tests/e2e/game.spec.js` (3 screen sizes) |
| FR-19 | Between 1 December and 6 January the game switches to a Christmas theme (visuals, greetings, presents instead of coins). The theme can be forced or switched off with `?theme=`. | Could | Implemented | `theme.json` (`seasons`), `tests/e2e/season.spec.js` |

### 4.3 Scoring, rewards and shop

| ID | Requirement | Priority | Status | Source |
|---|---|---|---|---|
| FR-20 | A level counts as **won** when the learner did not crash and scored at least 3 of 5 penalty kicks. | Must | Implemented | `finish_level()` |
| FR-21 | Stars: 0 if not won; otherwise 3 stars for 90 % correct or more, 2 stars for 70 % or more, else 1. | Must | Implemented | `finish_level()` |
| FR-22 | XP and coins are calculated **on the server** (see business rules BR-01 to BR-03). | Must | Implemented | `finish_level()` |
| FR-23 | The learner has a rank derived from total XP (six ranks, from *Rookie* to *Captain of the City*). | Should | Implemented | `rankOf()` in `game.js`, `theme.json` |
| FR-24 | The learner can buy cosmetic items (3 trails, 3 heroes, 2 balls, prices 60–180 coins) and choose which one is equipped. An item can be bought once; a purchase needs enough coins. | Should | Implemented | `buy_item()`, `set_prefs()`, `theme.json` |
| FR-25 | A leaderboard shows the top 50 learners by XP with nickname, XP and total of best stars. It shows nothing else and never lists the teacher. | Should | Implemented | `leaderboard()` |
| FR-26 | If a result cannot be saved (no connection, timeout after 15 seconds, other error), the learner sees a message and a **retry button**; for a too-fast repeat the message has no retry. | Should | Implemented | `saveRun()`, `ui.json` |
| FR-27 | Unexpected errors in the game are logged with the game, message and page. | Could | Partly implemented – logging works, the teacher has no screen to read the log | `logError()`, `client_errors` table |

### 4.4 Teacher panel – results

| ID | Requirement | Priority | Status | Source |
|---|---|---|---|---|
| FR-30 | The teacher sees every learner with XP, coins and the time of the last play. | Must | Implemented | `teacher_overview()` |
| FR-31 | For each learner the teacher sees the best result per level (stars, percentage, attempts). | Must | Implemented | `teacher_overview()` |
| FR-32 | For each learner the teacher sees the **10 most-missed questions** with the number of misses, written as the real question text. | Must | Implemented | `teacher_overview()`, `questionText()` |
| FR-33 | The panel shows clearly whether it is connected to the **live** or the **test** database. | Must | Implemented | `badge()` in `teacher.js` |

### 4.5 Teaching content, groups, lessons and assignments (foundation stage)

The database side of this block is built and tested; the teacher screens for it are planned (section 11).

| ID | Requirement | Priority | Status | Source |
|---|---|---|---|---|
| FR-40 | Teaching content is stored as **materials** with status draft, published or archived, split into sections (for example the 10 levels). | Must | Partly implemented – storage and import done, editor planned | migration `foundation` |
| FR-41 | Every question has a **permanent number** inside its material. The number never changes when the question is edited or moved and is never reused, even after the question is deleted (it is only marked deleted). Statistics point to this number. | Must | Implemented | `material_items`, `teacher_save_item()` |
| FR-42 | The Unit 3 content is imported once as the first material; importing the same source again changes nothing. | Must | Implemented | `teacher_import_material()`, `ensureMaterials()` |
| FR-43 | The teacher can organise learners into groups and set exactly who is in a group. | Should | Partly implemented – database only | `teacher_save_group()` |
| FR-44 | The teacher can record lessons with one learner or one group, with start time, duration (10–300 min) and private notes. | Should | Partly implemented – database only | `teacher_save_lesson()` |
| FR-45 | The teacher can assign a material to one learner or a group, optionally for a specific game, with a due date and a note. | Should | Partly implemented – database only | `teacher_assign()` |
| FR-46 | A learner sees only what was assigned to them (directly or through a group; published materials only) and the next lesson. A learner never sees teacher notes or other learners. | Must | Implemented in database | `my_plan()` |

### 4.6 Information for parents

| ID | Requirement | Priority | Status | Source |
|---|---|---|---|---|
| FR-50 | A public page explains in plain language how the child logs in, what is stored, what is **not** stored, who can see it, where it is stored and when it is deleted. | Must | Implemented | `parents/index.html`, `tests/e2e/parents.spec.js` |
| FR-51 | On the parent's request the teacher deletes the child's account and all results immediately. | Must | Implemented | FR-08 |

---

## 5. User stories and acceptance criteria

**US-01 – Learner signs in** *(FR-05)*
As a learner I want to sign in with my nickname and code so that my points are kept on every device.
- *Given* a valid nickname and code, *when* I press ENTER, *then* I see the level map with my XP, coins and best results.
- *Given* a wrong nickname or code, *then* I see "wrong nickname or code" and no information about which one was wrong.
- *Given* the server cannot be reached, *then* I see a connection message and can try again.

**US-02 – Learner plays a level** *(FR-12, FR-13, FR-20, FR-21)*
As a learner I want to answer the unit's questions as a game so that practising feels like playing.
- *Given* I choose a level, *when* I answer all parts and score 3 or more of 5 penalty kicks without losing all hearts, *then* the level is won and I get 1–3 stars by percentage correct.
- *Given* I choose a wrong gate, *then* I lose one heart and may retry while I have hearts left.
- *Given* I have lost all hearts, *then* the run ends as failed and earns no stars.

**US-03 – Learner cannot cheat the scores** *(FR-22, BR-01 to BR-04)*
As the teacher I want results calculated on the server so that points reflect real play.
- *Given* a modified page sends very high XP or coins, *then* the server caps them according to BR-02 and BR-03.
- *Given* two results arrive less than 20 seconds apart, *then* the second is rejected.

**US-04 – Learner spends coins** *(FR-24)*
As a learner I want to buy and equip items so that I can personalise my hero.
- *Given* I have enough coins and do not own the item, *when* I buy it, *then* coins decrease by its price and it is equipped.
- *Given* I do not have enough coins or already own it, *then* the purchase is refused with a message.
- *Given* an item I do not own, *then* I cannot equip it.

**US-05 – Teacher creates an account** *(FR-01 to FR-03)*
As the teacher I want to create an account from a nickname so that I can give a child access in under a minute.
- *Given* a free nickname of 2–20 allowed characters, *when* I press "Create", *then* the code is displayed once with a button that copies a ready message for the learner.
- *Given* a nickname that is taken, *then* I see "this nickname is taken" and nothing is created.

**US-06 – Teacher prepares the next lesson** *(FR-30 to FR-32)*
As the teacher I want to see best results and most-missed questions so that I repeat the right material.
- *Given* a learner has played, *then* I see per level the stars, percentage and attempts, and up to 10 most-missed questions as readable text with miss counts.
- *Given* a learner has not made mistakes yet, *then* the panel says so.

**US-07 – Parent asks for deletion** *(FR-08, FR-50, FR-51)*
As a parent I want to know what is stored about my child and have it deleted on request.
- *Given* I open the parents' page, *then* I can read what is and is not stored, who sees it and the 12-month deletion rule.
- *Given* I ask the teacher to delete, *then* the account and all results are removed.

---

## 6. Business rules

| ID | Rule |
|---|---|
| BR-01 | A level is won if the learner did not crash and scored at least 3 goals. Percentage = correct answers ÷ total tasks, rounded. Stars: 3 at ≥ 90 %, 2 at ≥ 70 %, otherwise 1 (0 if not won). |
| BR-02 | XP for a run = the smaller of the XP the game reports and 30 × correct answers, plus 20 per star, plus 30 for a win. |
| BR-03 | Coins for a run = the smaller of the coins the game reports and (100 + 40 × total tasks), plus 15 per star. |
| BR-04 | At least 20 seconds must pass between two saved runs by the same learner. A run has 1–80 tasks and at most 100 recorded answers. |
| BR-05 | The best result per level is the highest percentage and the most stars achieved; replaying never lowers it. |
| BR-06 | Rank thresholds by total XP: 0, 300, 800, 1,600, 2,800, 4,500. |
| BR-07 | A learner owns an item at most once; equipped items must be owned. |
| BR-08 | A question number inside a material is permanent and never reused (FR-41). |
| BR-09 | A learner's data is deleted 12 months after the last activity, by the teacher (FR-09), or immediately on request. |
| BR-10 | Teacher notes and other learners' data are never visible to a learner. |

---

## 7. Non-functional requirements

| ID | Area | Requirement | Status | Evidence |
|---|---|---|---|---|
| NFR-01 | Security | Learners never write directly to tables. Every change goes through a database function that validates the values. Each new function revokes public access and grants rights explicitly. | Implemented | migrations, `tests/db/security.test.sql` |
| NFR-02 | Security | Row-level security: a learner reads only their own data; the leaderboard exposes only nickname, XP and stars; the teacher reads everything. | Implemented | `tests/db/*.test.sql` |
| NFR-03 | Security | Only the teacher can run account administration; the server checks the teacher role on every call. | Implemented | `manage-students` |
| NFR-04 | Privacy | Store only nickname, points, coins, purchased items, results per level, missed questions and play times. No real name, email, phone, address, school, age, photo or location. No advertising or third-party tracking. | Implemented | parents' page, README |
| NFR-05 | Privacy | Data is stored in the EU (Frankfurt). Connections use HTTPS. | Implemented | README |
| NFR-06 | Data protection | A nightly backup of the live database is encrypted and kept 30 days. | Implemented | `.github/workflows/backup.yml` |
| NFR-07 | Availability | A scheduled job pings both databases every 3 days so the free projects are not paused. | Implemented | `.github/workflows/keepalive.yml` |
| NFR-08 | Environments | The live site uses the live database; every preview and local run uses the separate test database. Automated tests run in a demo mode without any database. | Implemented | `shared/config.js` |
| NFR-09 | Compatibility | The game and the panel work on a tablet, a phone and a desktop browser. | Implemented | `tests/e2e` |
| NFR-10 | Maintainability | Teaching content, theme and interface texts are kept in separate JSON files so they can change without touching the code. | Implemented | `games/hero-flight/*.json` |
| NFR-11 | Quality | Every change comes with an automated test; tests must pass before merge. | Implemented | `.github/workflows/tests.yml` |
| NFR-12 | Cost | Hosting and database run on free tiers. | Implemented | README |
| NFR-13 | Language | The interface is in Bulgarian with English learning content; tests check questions and texts. | Implemented | `tests/content.test.mjs` |

---

## 8. Data model (summary)

| Table | Purpose | Who can read |
|---|---|---|
| `profiles` | Account: nickname and role (student / teacher) | Own row; teacher |
| `games`, `shop_items` | Game catalogue and shop prices | Signed-in learners |
| `wallets` | XP, coins, owned and equipped items, speed per learner and game | Own row; teacher |
| `level_runs` | One row per finished level: score, stars, XP, coins, duration | Own rows; teacher |
| `answers` | Each answer with question number and correct/wrong | Own rows; teacher |
| `client_errors` | Errors reported by the game | Teacher |
| `materials`, `material_items` | Teaching content with permanent question numbers | Teacher (learners through `my_plan()`) |
| `groups`, `group_members` | Learner groups | Teacher |
| `lessons`, `lesson_materials` | Lessons with notes and linked materials | Teacher |
| `assignments` | Material assigned to a learner or a group, due date | Teacher; learner for own tasks |

---

## 9. Release and change process

1. A change is discussed and confirmed first: business intent, then user-story questions, then details.
2. Each task gets an ordered list with a cost estimate before work starts.
3. Work is done on a separate branch and delivered as a Pull Request with an explanation in two parts: the business view and the technical view.
4. Automated tests must be green. Cloudflare builds a preview link that uses the **test** database for the owner to try.
5. Merge only after the owner's approval. Changes to the live database are applied after the merge, with a warning of what will run.
6. The version number is shown in the game and in the teacher panel.

---

## 10. Traceability to implementation and tests

| Requirement group | Implemented in | Verified by |
|---|---|---|
| FR-01 – FR-08 Accounts and access | `supabase/functions/manage-students`, `shared/db.js`, `teacher/teacher.js` | `tests/e2e/teacher.spec.js`, `tests/db/security.test.sql` |
| FR-10 – FR-19 Game | `games/hero-flight/` | `tests/e2e/game.spec.js`, `tests/e2e/season.spec.js`, `tests/content.test.mjs` |
| FR-20 – FR-27 Scoring, shop, leaderboard | `finish_level()`, `buy_item()`, `set_prefs()`, `leaderboard()` in the `init` migration | `tests/db/security.test.sql` |
| FR-30 – FR-33 Teacher results | `teacher_overview()`, `teacher/teacher.js` | `tests/e2e/teacher.spec.js` |
| FR-40 – FR-46 Foundation | `foundation` migration | `tests/db/foundation.test.sql` |
| FR-50 – FR-51 Parents | `parents/index.html` | `tests/e2e/parents.spec.js` |

---

## 11. Planned work (from the repository)

- **Stage 2:** teacher screens for the material editor, groups, lessons, assignments and the list of inactive learners (FR-09, FR-40, FR-43 – FR-45).
- **Stage 3:** games read their questions from the database instead of `content.json`.
- Additional games on the same login, points and teacher panel.

---

## 12. Open items for the product owner to confirm

1. **Target learners:** is "roughly B1, children and teenagers" the correct statement of the target audience? It is inferred from the content and the unit.
2. **Success measures (G1):** no numeric targets exist. Should any be set (for example active learners per week)?
3. **Rank thresholds and shop prices (BR-06, FR-24):** confirm they are intended values and not placeholders.
4. **Language of the learner interface (NFR-13):** confirm Bulgarian interface with English content is the intended rule for all future games.
5. **FR-09 deletion rule:** confirm that deletion stays manual and that 12 months is the final period.
6. **Accessibility:** no accessibility requirement is written down (for example colour contrast, reduced motion, keyboard use). Decide whether to add one.
7. **Offline use:** the game needs a connection. Confirm this is acceptable.

*Document history:* v0.1 (December 2026) – first draft from the repository, awaiting review.
