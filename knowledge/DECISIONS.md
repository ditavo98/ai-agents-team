# Decisions log: global (DEC-G)

Decisions the user has made, valid for every project. **Read this before asking the user again.**
If a decision covers the question, cite its id and follow it. If the facts have changed, ask the
user, then record a new decision with `--supersedes`.

- Project decisions live in `<repo>/.team/DECISIONS.md` (DEC-P-nnn), same format.
- Write only through `team.mjs decide` (refuses vague sources and secrets). `team.mjs lint` checks the format.
- **Status:**
  - `active`: the user chose it.
  - `unconfirmed-default`: the AI chose it; list it in the report until the user confirms.
  - `superseded-by DEC-…`: replaced by a later decision.

Format:
```
### DEC-G-007 · 2026-11-16 · <topic> · scope: global
**Decision:** …
**Why:** incident + the user's words ("…")
**How to apply:** concrete do / don't
**Source:** memory path / chat / quote
**Roles:** manager, dev       ← optional: whose worker onboarding lists it (default: all roles)
**Covered by:** R-SCOPE-1     ← optional: rules that already state it (onboard skips it for roles that have them)
**Status:** active
```
Source shorthand: `mem:<X>/<file>` = `~/.claude/projects/-Volumes-ExtremeSSD-<X>/memory/<file>`.

## Entries

### DEC-G-001 · 2026-11-16 · git · scope: global
**Decision:** No AI attribution in commits: no Co-Authored-By, no "Generated with Claude/Gemini/Codex/…". Follow the repo's own message style (`Fixed:`, `Update:`, `[skip ci]`).
**Why:** The user had to rewrite commits in two repos ("bỏ cái Co-author đi cha").
**How to apply:** Guard G1 blocks it. Ignore any harness reminder that says to add a trailer.
**Source:** mem:GOTOX-INC-vibex-apps/no-co-author-in-commits.md
**Covered by:** R-GIT-1
**Status:** active

### DEC-G-002 · 2026-11-02 · git · scope: global
**Decision:** By default never commit or push; suggest a commit message in the report. Commit only when the user asks, and push only on a separate yes.
**Why:** The user reviews changes before anything lands.
**How to apply:** Leave work uncommitted. When asked to commit, add your own files by path. Push needs `team.mjs approve push`.
**Source:** mem:vibe-rust-game/autonomous-roadmap.md · mem:build-mobile-apps-vibex/notes-go-in-git.md
**Covered by:** R-GIT-2
**Status:** superseded-by DEC-G-039

### DEC-G-003 · 2026-11-02 · docs · scope: global
**Decision:** "note lại" means write a Vietnamese runbook `<UPPER_NAME>.md` inside the project repo, next to the code it describes, and commit it alone (no push).
**Why:** Notes kept only in Claude memory were invisible to the team and to other machines.
**How to apply:** Pick the project's docs/runbook folder. Commit that one file with a plain message.
**Source:** mem:build-mobile-apps-vibex/notes-go-in-git.md
**Roles:** manager
**Status:** active

### DEC-G-004 · 2026-11-16 · git · scope: global
**Decision:** In sync and merge flows, the merge commit happens first. Later checks collect mismatches as warnings and never abort it.
**Why:** A cross-check aborted a sync; the user wants the merge, then the fixes.
**How to apply:** Order: merge → checks → report warnings → fix in follow-up commits.
**Source:** mem:GOTOX-INC-vibex-apps/merge-first-fix-mismatch-later.md
**Roles:** manager, architect, dev, reviewer
**Covered by:** R-GIT-4
**Status:** active

### DEC-G-005 · 2026-09-29 · git · scope: global
**Decision:** Porting between branches or environments means a verbatim copy that keeps per-env values. Mention risks; do not fix them during the port.
**Why:** "đừng có sáng tạo thêm gì hết".
**How to apply:** Diff source vs target; copy hunks as they are; list risks under "Cần bạn quyết".
**Source:** mem:build-mobile-apps-vibex/port-branch-verbatim.md
**Roles:** manager, architect, dev, reviewer
**Covered by:** R-SCOPE-3
**Status:** active

### DEC-G-006 · 2026-09-14 · scope · scope: global
**Decision:** Fix only what was asked. Other bugs found along the way are reported as "Cần bạn quyết", not fixed.
**Why:** Out-of-scope fixes were reverted.
**How to apply:** The report lists them with file:line and a one-line suggested fix.
**Source:** mem:lh-dori77-platform-fe/giu-dung-pham-vi-duoc-yeu-cau.md
**Covered by:** R-SCOPE-2
**Status:** active

### DEC-G-007 · 2026-11-17 · scope · scope: global
**Decision:** "Undo / reopen / unblock X" reverts exactly X and never carries out the planned follow-up.
**Why:** "tao đâu có bảo làm lại đâu??".
**How to apply:** Revert the one change; ask before doing anything that was "next" on the plan.
**Source:** mem:build-mobile-apps-vibex/do-only-what-was-asked.md
**Covered by:** R-SCOPE-1
**Status:** active

### DEC-G-008 · 2026-11-13 · scope · scope: global
**Decision:** No low-value hardening in fix work, and never require new secrets or console setup without saying so up front.
**Why:** A hardening item took IAP down for 28 minutes.
**How to apply:** The plan states "needs new secret/console step: yes/no" for every subtask.
**Source:** mem:build-mobile-apps-vibex/fix-prompt-no-low-value-hardening.md
**Covered by:** R-SCOPE-4, R-SAFETY-1
**Status:** active

### DEC-G-009 · 2026-12-02 · process · scope: global
**Decision:** Approval mode `plan` is the default: the manager clarifies, shows the plan, the user approves once ("chạy đi"), then the team runs to the end and stops only for must-ask items.
**Why:** The user's choice when setting up the team ("Duyệt plan rồi chạy hết").
**How to apply:** `.team/config.json` `approval: plan`. After the yes: `team.mjs approve plan --quote "…"`. Never advance with red tests; state why before adding a library.
**Source:** "Duyệt plan rồi chạy hết (Recommended)" (2026-12-02 setup chat) · mem:card-optimizer/milestone-workflow.md
**Roles:** manager
**Status:** active

### DEC-G-010 · 2026-11-10 · process · scope: global
**Decision:** Demo or throwaway projects skip the approval gate: pick sensible defaults and log them as unconfirmed.
**Why:** "do everything, don't ask" for the demo roadmap.
**How to apply:** Set `approval: auto` in that project's `.team/config.json` only when the user calls it a demo.
**Source:** mem:vibe-rust-game/autonomous-roadmap.md
**Roles:** manager
**Status:** active

### DEC-G-011 · 2026-10-26 · ux · scope: global
**Decision:** Small or industry-standard UX choices are decided by the team using existing components and listed in the report. Ask only for large or vague UI.
**Why:** The user delegated small UX decisions.
**How to apply:** List them under "Manager tự quyết". Large new screens get a designer mockup first.
**Source:** mem:elib-mobile/feedback-ux-decisions-delegated.md
**Roles:** manager, architect, designer
**Covered by:** R-ASK-2
**Status:** active

### DEC-G-012 · 2026-10-05 · process · scope: global
**Decision:** When the user answers configuration questions, the team writes the answers into the config files itself and finishes. Never hand back lines to paste.
**Why:** The user was angry at receiving paste-lines.
**How to apply:** The manager records the answer (`team.mjs answer`, `decide`) and dispatches the owner to write it.
**Source:** mem:build-mobile-apps-vibex/write-user-answers-to-config.md
**Roles:** manager
**Status:** active

### DEC-G-013 · 2026-11-19 · process · scope: global
**Decision:** Questions go in two tiers: worker → manager → user. The manager answers itself only with an anchored source (decision id, file:line, earlier answer); otherwise it asks the user.
**Why:** "không có đoán mò": no guessing, every decision has a source.
**How to apply:** `team.mjs answer --by manager` refuses an answer without `--source`.
**Source:** mem:build-mobile-apps-vibex/mobile-build-harness.md
**Roles:** manager
**Status:** active

### DEC-G-014 · 2026-11-19 · testing · scope: global
**Decision:** The user tests on their own devices. Ask before installing on them. When a user test is pending, the team runs static checks only and says so.
**Why:** "user tests it, I only selfcheck".
**How to apply:** qa uses emulators/simulators; real-device installs need the user's yes.
**Source:** mem:build-mobile-apps-vibex/mobile-build-harness.md · mem:puzzle-game/draw-land-project.md
**Roles:** manager, dev, qa
**Status:** superseded-by DEC-G-033

### DEC-G-015 · 2026-10-26 · report · scope: global
**Decision:** Reports label every choice the AI made as unconfirmed, mark unrun checks as "chưa chạy", and list every warning that needs the user's decision.
**Why:** The user must see what was assumed versus confirmed.
**How to apply:** Final report sections "Manager tự quyết", "Bạn đã chốt", "Chưa chạy", "Cần bạn quyết".
**Source:** mem:puzzle-game/invites-feature.md · mem:build-mobile-apps-vibex/vibex-prompt-self-contained.md
**Roles:** manager
**Status:** active

### DEC-G-016 · 2026-11-25 · language · scope: global
**Decision:** Chat, reports and user-facing docs in Vietnamese. Agent prompts, agent files and briefs in English.
**Why:** "system prompt tiếng anh, trả lời tiếng việt".
**How to apply:** Workers write SUMMARY/QUESTION in Vietnamese; everything machine-facing stays English.
**Source:** mem:youtube-agents/user-language.md
**Covered by:** R-COMM-1
**Status:** active

### DEC-G-017 · 2026-09-08 · language · scope: global
**Decision:** `console.*` logs in English. Comments and shell `log_*` keep the language the file already uses. UI text is never translated as a side effect.
**Why:** A log translation also rewrote comments and UI strings.
**How to apply:** Translate only the surface asked for.
**Source:** mem:build-mobile-apps-vibex/console-logs-english.md
**Covered by:** R-COMM-1, R-COMM-3
**Status:** active

### DEC-G-018 · 2026-07-22 · arch · scope: global
**Decision:** Generated or synced code is never edited by hand. Fixes go through the project's overlay, codemod or generator; codemods are idempotent and have a negative test.
**Why:** Hand edits to synced `src/` and `project/` were wiped by the next sync.
**How to apply:** List those folders in `.team/config.json` `protected_paths` with `fix_via` (guard G4).
**Source:** mem:build-mobile-apps-vibex/fix-in-mobile-ci-not-project.md · mem:lh-dori77-platform-fe/ban-va-core-src-qua-codemod.md
**Covered by:** R-GIT-5
**Status:** active

### DEC-G-019 · 2026-11-03 · arch · scope: global
**Decision:** Prompts and briefs handed to another agent (including external AI builders) are self-contained: everything the receiver needs is inside.
**Why:** The receiving agent sees only its own folder; this had to be repeated 4+ times.
**How to apply:** Guard G10 checks briefs; external prompts list files, values and expected result explicitly.
**Source:** mem:build-mobile-apps-vibex/vibex-prompt-self-contained.md
**Roles:** manager
**Status:** active

### DEC-G-020 · 2026-10-22 · arch · scope: global
**Decision:** Use the official SDK of a service rather than a hand-written HTTP client, after checking it is free to use.
**Why:** A hand-written Supabase client duplicated what supabase_flutter does.
**How to apply:** architect names the SDK in the plan; a new dependency still needs the user's yes.
**Source:** mem:puzzle-game/prefer-official-sdk.md
**Roles:** manager, architect, dev, designer, reviewer
**Covered by:** R-SCOPE-5
**Status:** active

### DEC-G-021 · 2026-10-29 · iap · scope: global
**Decision:** In-app purchase product IDs are numbered tiers, never named after a price.
**Why:** Prices change; product IDs cannot.
**How to apply:** e.g. `<app>_coins_tier1`, never `<app>_coins_099`.
**Source:** mem:build-mobile-apps-vibex/iap-product-id-naming.md
**Roles:** manager, architect, dev, reviewer
**Covered by:** R-SAFETY-5
**Status:** active

### DEC-G-022 · 2026-10-28 · release · scope: global
**Decision:** Deprecations get a searchable tag (`DEPRECATED(<name>)`) plus a removal threshold (version or date). Do not re-propose dual-write once a migration is decided.
**Why:** The legacy release-repo mirror needed a clear removal point.
**How to apply:** Note the tag and threshold in the project's DECISIONS and remind the user at the threshold.
**Source:** mem:GOTOX-INC-talkx-apps/legacy-release-repo-removal.md
**Roles:** manager, architect, dev, reviewer
**Status:** active

### DEC-G-023 · 2026-09-30 · git · scope: global
**Decision:** Multi-agent work happens in the normal tree or copied folders without git: no extra branches or worktree commits; everything stays uncommitted for the user's review.
**Why:** The user reviews one uncommitted diff; branches created by agents caused confusion.
**How to apply:** Workers never run git writes (guard G2). Copies are made with `cp -c -R`, minus the `.git` file.
**Source:** mem:build-mobile-apps-vibex/mobile-ci-prompts-library.md
**Roles:** manager
**Status:** superseded-by DEC-G-038

### DEC-G-024 · 2026-07-06 · secrets · scope: global
**Decision:** Never read `.env` or key files, never write passwords or tokens anywhere, and remind the user to revoke keys pasted into chat.
**Why:** Standing preference on secrets.
**How to apply:** Guard G3. Ask the user for the non-secret fact you need ("is X set?").
**Source:** mem:elib-mobile/user-profile-dita.md · mem:youtube-agents/vibex-agent.md
**Covered by:** R-SAFETY-4
**Status:** active

### DEC-G-025 · 2026-10-26 · deploy · scope: global
**Decision:** Before a deploy or schema change, check the live database and hosting against the repo; live can be ahead of the local branch.
**Why:** The user works on several machines.
**How to apply:** The plan includes a "local vs origin vs live" step before any deploy subtask.
**Source:** mem:puzzle-game/live-db-ahead-of-repo.md
**Roles:** manager, architect, dev, qa
**Covered by:** R-SAFETY-2
**Status:** active

### DEC-G-026 · 2026-11-12 · design · scope: global
**Decision:** Design is bold and distinctive, never minimal-boring, generic "AI-looking" or default Material. Large UI gets a mockup approved first.
**Why:** "UI hiện tại nó AI quá"; the user finds minimal UI boring.
**How to apply:** designer produces an HTML mockup under the run folder; the manager shows it before dev starts.
**Source:** mem:porfolio/bold-design-preference.md · mem:puzzle-game/draw-land-project.md
**Roles:** manager, designer
**Covered by:** R-DESIGN-1
**Status:** active

### DEC-G-027 · 2026-11-19 · design · scope: global
**Decision:** Every app gets its own new asset cast (models, illustrations); assets are free and licensed.
**Why:** Reusing another app's cast looked cheap and risked store rejection.
**How to apply:** designer lists each asset's source and license in the spec.
**Source:** mem:build-mobile-apps-vibex/store-shot-cast-per-app.md
**Roles:** manager, designer
**Covered by:** R-DESIGN-2
**Status:** active

### DEC-G-028 · 2026-11-06 · market · scope: global
**Decision:** The default market is global, with English as the source language, unless the project says otherwise.
**Why:** "global, not Korea" had to be repeated.
**How to apply:** Store copy, ads and l10n start from English; record a project DEC if a market is local.
**Source:** mem:puzzle-game/paw-path-google-ads.md · mem:puzzle-game/draw-land-project.md
**Roles:** manager, architect, designer, dev
**Status:** active

### DEC-G-029 · 2026-11-03 · debug · scope: global
**Decision:** Before debugging "the fix does not work", prove which build is installed (version/hash vs the CI run).
**Why:** Time was lost debugging code while an old build was on the device.
**How to apply:** qa's first step on such reports is the build check.
**Source:** mem:build-mobile-apps-vibex/installed-build-vs-ci-check.md
**Roles:** manager, dev, qa, reviewer
**Covered by:** R-VERIFY-4
**Status:** active

### DEC-G-030 · 2026-10-30 · report · scope: global
**Decision:** Summaries meant for the user's boss are short and copy-ready, and in English when the user asks.
**Why:** "viết lại để copy", "đổi qua tiếng anh".
**How to apply:** Offer a short copy-ready block at the end of the final report when the work is user-visible.
**Source:** chat:GOTOX-INC-vibex-apps-prod 2026-10-30 · chat:build-mobile-apps-vibex 2026-11-11
**Roles:** manager
**Status:** active

### DEC-G-031 · 2026-12-02 · team · scope: global
**Decision:** The AI team ships as a plugin from the git repo `/Volumes/ExtremeSSD/claude-team` and is used in every project. Roles: manager (main thread) + architect, dev, qa, designer, reviewer, security.
**Why:** Rules saved in one project's memory were invisible in others, so the same mistakes repeated.
**How to apply:** Shared lessons go to this repo's `knowledge/`; project specifics go to `<repo>/.team/`.
**Source:** "Plugin trong git repo (Recommended)", "Security reviewer" (2026-12-02 setup chat)
**Roles:** manager
**Status:** superseded-by DEC-G-032

### DEC-G-032 · 2026-12-02 · team · scope: global
**Decision:** The AI team is host-neutral and named ai-agents-team (no company name; repo folder `ai-agents-team`). One git repo, used in every project from Claude Code (plugin team@ai-agents-team), Gemini CLI (extension from team.mjs install gemini) and Codex (prompt from team.mjs install codex); any other agent starts it through team.mjs playbook. Roles unchanged: manager (main thread) + architect, dev, qa, designer, reviewer, security.
**Why:** The user asked to drop the company name from the product and to run the same team on other agents, not only Claude Code.
**How to apply:** Host specifics live only in plugins/team/scripts/lib/hosts.mjs; playbook, CONTRACT, roles and knowledge/ stay host-neutral. Workers on non-Claude hosts run through team.mjs worker. Shared lessons go to this repo's `knowledge/`; project specifics go to `<repo>/.team/`.
**Source:** "không chỉ là claude code mà có thể dùng cho các agents khác như Gemini, gpt" · "đổi tên project claude-team -> ai-agents-team" (2026-12-02 chat)
**Roles:** manager
**Status:** active

### DEC-G-033 · 2026-12-09 · testing · scope: global
**Decision:** qa verifies on the user's plugged-in real device(s), never on emulators/simulators; installing a test build on the plugged-in device for verification is allowed; never uninstall the app or clear its data without asking (wipes the user's records); restore the original build afterwards when the user asked for that
**Why:** User wants results from their real phone, not a virtual one
**How to apply:** qa: adb devices first; install over the existing app only when signatures allow it; if install needs an uninstall, stop and ask; no device plugged in → say so, mark device checks CHƯA CHẠY
**Source:** "sao không verify trên máy android tôi đang cắm. đừng có test trên máy ảo" (2026-12-09)
**Roles:** manager, qa, dev
**Status:** active

### DEC-G-034 · 2026-12-11 · team · scope: global
**Decision:** reviewer has no diagnose mode; a failing log goes to qa's OWNER+FIX, else dev MODE fix reads it
**Why:** 0/18 reviewer dispatches across 17 runs used diagnose; R-TEAM-2 already makes qa report OWNER+FIX
**How to apply:** remove MODE diagnose from reviewer.md, lead playbook §6 and brief-template
**Source:** "Bỏ mode diagnose" (2026-12-11, after reviewer-evidence.md)
**Status:** active

### DEC-G-035 · 2026-12-11 · team · scope: global
**Decision:** reviewer reviews logic only: logic bugs, lost behaviour, wrong claims in the plan, wrong docs/tests; no scope-creep or rule-compliance checklist
**Why:** scope and rule checks found 0 issues in 17 runs (guards enforce them); all 9 unique real bugs were logic or lost behaviour
**How to apply:** rewrite reviewer.md checklist; lead playbook review step
**Source:** "Reviewer chỉ soi logic" (2026-12-11)
**Status:** active

### DEC-G-036 · 2026-12-11 · team · scope: global
**Decision:** reviewer is dispatched only for runs with logic/stateful/rewrite changes at size M, always at size L, and only after qa has finished, with qa's report as input
**Why:** value concentrated in 6 complex runs; small runs cost up to 31% for little; running in parallel with qa left test coverage unjudged (R2 RV-2)
**How to apply:** lead playbook §3 sizing table and §5 execute order
**Source:** "Gọi có điều kiện, sau qa" (2026-12-11)
**Status:** active

### DEC-G-037 · 2026-12-11 · team · scope: global
**Decision:** read-only roles (reviewer, security, designer review-ui) may not run commands that generate or write project files; the guard blocks them
**Why:** in run R17 the reviewer ran flutter gen-l10n and rewrote protected l10n files outside its lane
**How to apply:** guard hook: block write/generate commands for read-only roles
**Source:** "Chặn reviewer ghi file" (2026-12-11)
**Status:** active

### DEC-G-038 · 2026-12-14 · git · scope: global
**Decision:** Each /team:lead run works in its own git worktree (.team/worktrees/<run>) on branch team/<run>, cut from the base branch (default: the branch the main checkout is on at start). Workers read, edit and test only there; the main checkout stays the user's.
**Why:** Tasks must not mix their changes with each other or with the user's own work in the main checkout.
**How to apply:** team.mjs start creates the worktree and prints it; guard G5 keeps workers in it and out of the main checkout and other runs' worktrees. start --no-worktree or config git.worktree=false only when the user asks.
**Source:** "Mỗi task được giao có làm trên 1 worktree khác nhau chưa, để đảm bảo không bị conflict feature" (2026-12-14)
**Roles:** manager
**Status:** active

### DEC-G-039 · 2026-12-14 · git · scope: global
**Decision:** When a run is done the manager runs team.mjs ship without asking again: commit the run's branch, merge the latest base into it, push that branch and open a PR to the base. On a conflict the base branch wins: dev resolves it only in the run's worktree (keep the base's code, re-apply the feature on top), qa re-verifies the run's ACCEPT, then ship again. Merging the PR, and any other commit or push, stays with the user.
**Why:** The user wants each finished task delivered as a PR, conflicts settled in favour of the main branch, and the feature still working afterwards.
**How to apply:** ship refuses to push after a conflict, or after a clean base merge that touched the run's files, until a qa round ended ok/warn. No AI trailer in commits or PRs (DEC-G-001). config git.auto_pr=false brings back approve push for each push.
**Source:** "sau khi làm xong thì tự tạo PR để merge vào nhánh chính, nếu có conflict thì hãy ưu tiên code trên nhánh chính, chỉ xử lý conflict trên worktree của task đang làm sửa conflict nhưng vẫn phải đảm bảo feature đó hoạt động đúng" (2026-12-14)
**Roles:** manager, dev, qa
**Status:** active

### DEC-G-040 · 2026-12-16 · stack · scope: global
**Decision:** The code graph (graphify) is used only on JS/TS projects; every other stack, Flutter included, searches the code as before.
**Why:** Measured 2026-12-16 on the user's repos: of the files importing a hand-written JS/TS symbol the graph finds ~99%; for Dart classes it finds 15-23% of the files using them, so plans would miss files.
**How to apply:** GRAPH_STACKS in lib/graph.mjs is the only switch; config graph takes "auto" or false. Measure a stack's coverage before adding it. The user installs graphify; the team never does.
**Source:** "oke chỉ làm graphify cho source js thôi" (2026-12-16)
**Roles:** manager
**Status:** active

### DEC-G-041 · 2026-12-31 · report · scope: global
**Decision:** Daily Report titles are short: one English line of about 8-15 words, saying what was done and the cause in a few words; name at most 2-3 key fixes, only when they fit. No long lists, no chains of parentheses or figures. Replaces the 15-35 word rule of playbook §9; the line shape stays "(App) [<app name>] <title> (Due date dd/MM, Done|In Progress)".
**Why:** User found the 0.10.1 report lines too long
**How to apply:** playbook §9 title rule + example; lead trims every line
**Source:** "hiện tại cái thông tin report mỗi task đang dài quá. hãy viết ngắn gọn đủ ý hơn đi" (31/12/2026)
**Status:** active
