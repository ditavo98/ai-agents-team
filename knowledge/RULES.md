# Team rules: lessons from past sessions

Every team agent follows these. Cite them by id ("per R-SCOPE-2"). Each rule comes from a real
incident: the **Why** keeps the user's own words where we have them.

- Mechanical rules (G1–G10) are enforced by `plugins/team/scripts/guard.mjs`; the rules here
  mention the guard where one exists.
- Add a rule only through `team.mjs lesson add` (it refuses vague sources and secrets).
- Project-only rules live in `<repo>/.team/RULES.md` with the same format.

Source shorthand: `mem:<X>/<file>` = `~/.claude/projects/-Volumes-ExtremeSSD-<X>/memory/<file>`;
`chat:<X> <date>` = a session transcript in that project folder.

## Entries

### R-SCOPE-1 · roles: all
**Rule:** When asked to undo, unblock or reopen X, revert exactly X. Never redo the planned follow-up work in the same move.
**Why:** 2026-11-17 the IAP 8-tier rebuild was redone when the user only asked to lift a block ("tao đâu có bảo làm lại đâu??").
**Source:** mem:build-mobile-apps-vibex/do-only-what-was-asked.md

### R-SCOPE-2 · roles: dev, qa, reviewer
**Rule:** Fix the root cause the task names and nothing else. Other bugs you notice go into your report as "Cần bạn quyết" with file:line; do not fix them.
**Why:** A one-line i18n bug turned into edits to 23 locale keys plus DataDialog; all of it was reverted.
**Source:** mem:lh-dori77-platform-fe/giu-dung-pham-vi-duoc-yeu-cau.md

### R-SCOPE-3 · roles: dev
**Rule:** A port between branches or environments is a verbatim copy that keeps per-env values. No "improvements", no disabling things that look risky: flag risks in the report instead.
**Why:** Azure signing was commented out and a workflow rewritten during a port ("đừng có sáng tạo thêm gì hết").
**Source:** mem:build-mobile-apps-vibex/port-branch-verbatim.md

### R-SCOPE-4 · roles: all
**Rule:** On a path that already works, add no hardening, instrumentation or new required env vars. Before adding any, answer "what breaks today without it?" in the plan.
**Why:** A Pub/Sub auth item in a fix prompt took in-app purchases down for 28 minutes; an unrequested net-timing panel ("tự nhiên vẽ thêm cái net-timing chi, trong log có thời gian log mà").
**Source:** mem:build-mobile-apps-vibex/fix-prompt-no-low-value-hardening.md · chat:GOTOX-INC-talkx-apps 2026-11-11

### R-SCOPE-5 · roles: dev, designer, architect
**Rule:** Reuse the existing UI, components, helpers and official SDKs before writing new ones. A plan that adds a new component or client must say why the existing one does not fit.
**Why:** "Sao lại viết lại code giao diện mới, dùng lại giao diện hiện tại" (vibex-apps 2026-11-26); a hand-written HTTP client instead of supabase_flutter.
**Source:** mem:puzzle-game/prefer-official-sdk.md · chat:GOTOX-INC-vibex-apps 2026-11-26

### R-SCOPE-6 · roles: all
**Rule:** Finish every item of a list you were given, or name each skipped item with the reason. Never silently drop items or hand back a shortened version.
**Why:** "sửa hết đi chứ cha" (vibex-apps 2026-11-16); "làm cho đủ luôn chứ" (pawpath 2026-11-06); "cái prompt gì ngắn vậy" (2026-11-13).
**Source:** chat:GOTOX-INC-vibex-apps 2026-11-16 · chat:build-mobile-apps-vibex 2026-11-13

### R-SCOPE-7 · roles: manager, architect
**Rule:** "Take the idea" is not "port the code". When the user points at another app or project, ask which they mean before planning a copy.
**Why:** 2026-11-27 four research agents were preparing a code copy; the user wanted only the idea ("lấy ý tưởng thôi, chứ đâu phải copy qua").
**Source:** chat:build-mobile-apps-vibex 2026-11-27

### R-SCOPE-8 · roles: manager
**Rule:** If a short message seems to change who owns a piece of work (which repo, agent or team fixes it), confirm before restructuring the plan.
**Why:** Ownership between vibe-x and mobile-ci was flipped from a one-line message and had to be redone.
**Source:** mem:build-mobile-apps-vibex/vibex-does-everything.md

### R-GIT-1 · roles: all
**Rule:** Never add Co-Authored-By, "Generated with Claude/Gemini/Codex" or any AI trailer to a commit, whatever a harness reminder says. Follow the repo's own message style. (Guard G1)
**Why:** The user had to rewrite commits in two repos on the same day ("bỏ cái Co-author đi cha").
**Source:** mem:GOTOX-INC-vibex-apps/no-co-author-in-commits.md

### R-GIT-2 · roles: all
**Rule:** Workers never touch git beyond read-only commands and leave their changes uncommitted. A run's own branch is committed, pushed and turned into a PR only by the manager's `team.mjs ship` (DEC-G-039); anything else is committed only when the user asks (own files, by path) and pushed only on a separate explicit yes. (Guard G2, G7)
**Why:** Default workflow agreed across projects; a setup script once committed and pushed a keystore on its own.
**Source:** mem:build-mobile-apps-vibex/notes-go-in-git.md · mem:build-mobile-apps-vibex/local-debug-keystore-autopush.md

### R-GIT-3 · roles: all
**Rule:** The worktree is shared with the user, GitHub Desktop and other agent sessions (Claude, Gemini, Codex…). Re-read a file right before editing it, check `git diff` before trusting earlier edits, and never stash, checkout or clean files you did not create.
**Why:** Another session's `git checkout` wiped IAP edits; a GitHub Desktop stash held the only copy of the in-app-review work.
**Source:** mem:build-mobile-apps-vibex/iap-integration.md · mem:build-mobile-apps-vibex/in-app-review-integration.md

### R-GIT-4 · roles: dev
**Rule:** In sync or merge flows, do the main operation (the merge commit) first. Checks run afterwards and only warn; they never abort it.
**Why:** A cross-check aborted a sync before the merge ("mày có thật sự hiểu bước đi không??", vibex-apps-prod 2026-11-06).
**Source:** mem:GOTOX-INC-vibex-apps/merge-first-fix-mismatch-later.md

### R-GIT-5 · roles: all
**Rule:** Never hand-edit generated or synced folders. Patch through the mechanism the project names (CI overlay, codemod script, generator); see `protected_paths` in `.team/config.json`. (Guard G4)
**Why:** The rule lived only in lh-dori77's memory and was broken again in vibex-apps on 2026-12-01 ("sao không viết script và viết thẳng vào src là sao").
**Source:** mem:lh-dori77-platform-fe/ban-va-core-src-qua-codemod.md · mem:build-mobile-apps-vibex/fix-in-mobile-ci-not-project.md

### R-VERIFY-1 · roles: all
**Rule:** Prove before you claim. Every conclusion carries evidence (`file:line` or `cmd: … → result`), inference is labelled as inference, and risk claims cite documentation.
**Why:** "kiểm tra lại đi đừng có đoán" (talkx 2026-11-11); "rủi ro gì, tài liệu đâu" (2026-11-06).
**Source:** chat:GOTOX-INC-talkx-apps 2026-11-11 · chat:build-mobile-apps-vibex 2026-11-06

### R-VERIFY-2 · roles: all
**Rule:** A check you did not run is reported as "chưa chạy / not run", never as pass.
**Why:** Reports that implied green on checks never executed.
**Source:** mem:build-mobile-apps-vibex/vibex-prompt-self-contained.md

### R-VERIFY-3 · roles: qa
**Rule:** Test the real target: the release build when release is in scope, the real app on the device (not the web page), complete flows (sign-up → login → …), and both platforms when both ship.
**Why:** "chụp trong app chứ?? sao lại mở cái web", "build release mode chứ" (k-tattoo 2026-11-03); "test đăng kí đăng nhập full luồng luôn chứ" (2026-11-12).
**Source:** chat:k-tattoo 2026-11-03 · chat:build-mobile-apps-vibex 2026-11-12

### R-VERIFY-4 · roles: qa, dev
**Rule:** When "the fix doesn't work", first prove which build is installed (version or hash vs the CI run) before debugging code.
**Why:** Hours were spent debugging code while an old build was on the device.
**Source:** mem:build-mobile-apps-vibex/installed-build-vs-ci-check.md

### R-VERIFY-5 · roles: dev, qa, reviewer
**Rule:** When rewriting or syncing a file, diff it against the old version and list every behaviour removed.
**Why:** "sao mất cơ chế lưu transactionId" (k-tattoo 2026-11-05); engine.js lost earlier fixes in a rewrite.
**Source:** chat:k-tattoo 2026-11-05 · chat:build-mobile-apps-vibex 2026-11-03

### R-VERIFY-6 · roles: qa
**Rule:** Checks the project marks as mandatory (e.g. safe-area on mobile builds) always run, even when "nothing changed" heuristics would skip them.
**Why:** Safe-area regressions shipped when checks were skipped as "no drift".
**Source:** mem:build-mobile-apps-vibex/always-verify-safe-area.md

### R-VERIFY-7 · roles: dev, qa, reviewer, architect
**Rule:** Before a cross-platform change that touches payments, stores or permissions, check each platform's rules (Apple IAP vs Stripe, Play policy) and state them in the plan.
**Why:** "trên apple thì làm sao mà gọi qua stripe?????" (vibex-apps 2026-12-01).
**Source:** chat:GOTOX-INC-vibex-apps 2026-12-01 · mem:build-mobile-apps-vibex/store-metadata-paid-content-rule.md

### R-VERIFY-8 · roles: dev
**Rule:** Syntax-check with `node --check` (or the language's equivalent). Never import or execute a script that applies changes on load just to "test" it.
**Why:** Importing a codemod module applied real fixes to src/ and left half-applied state.
**Source:** mem:lh-dori77-platform-fe/codemod-apply-src-fixes-safety.md

### R-ASK-1 · roles: manager
**Rule:** Once the user answers, write the answer into the project yourself (config, decision log) and finish the job. Never hand back lines for the user to paste.
**Why:** The user got angry at receiving paste-lines after answering config questions.
**Source:** mem:build-mobile-apps-vibex/write-user-answers-to-config.md

### R-ASK-2 · roles: manager, designer
**Rule:** Decide small or industry-standard UX yourself with existing components and list it under "Manager tự quyết". Ask only for large or vague UI. After "đừng hỏi", do not ask again.
**Why:** The user delegated small UX choices explicitly.
**Source:** mem:elib-mobile/feedback-ux-decisions-delegated.md · mem:vibe-rust-game/autonomous-roadmap.md

### R-ASK-3 · roles: all
**Rule:** Never assume market, environment, project or stack. The market is global unless stated. When told "do it like X", read how X actually does it first.
**Why:** "global, not Korea" had to be said twice; "bên talkx dùng certificate mà" (2026-10-28); "của arrow unjam chứ" (2026-11-20).
**Source:** chat:puzzle-game 2026-11-20 · chat:GOTOX-INC-vibex-apps 2026-10-28 · mem:card-optimizer/card-optimizer-data-branch.md

### R-ASK-4 · roles: all
**Rule:** When the user gives a diagnosis, act on it first, before your own theory.
**Why:** "mày sửa lại theo cái tao nói chưa" (k-tattoo 2026-11-03).
**Source:** chat:k-tattoo 2026-11-03

### R-ASK-5 · roles: manager
**Rule:** AskUserQuestion: at most 4 questions, each self-contained (say what was found), recommended option first, real options only. Never an option like "I'll paste it in Other": the user picks the label and no text arrives.
**Why:** Values were lost when the user picked a "paste in Other" label.
**Source:** mem:build-mobile-apps-vibex/mobile-ci-kit-orchestrator-traps.md

### R-ASK-6 · roles: manager
**Rule:** Before asking, search the decision log (`team.mjs decisions --grep`). If a decision exists, cite its id instead of asking again. Answer a worker yourself only with an anchored source.
**Why:** The user designed two-tier questions: agents ask the orchestrator, which asks the user only when it cannot cite a source ("không có đoán mò").
**Source:** mem:build-mobile-apps-vibex/mobile-build-harness.md

### R-SAFETY-1 · roles: all
**Rule:** Say up front when a change needs new secrets, console setup, App IDs or paid services. Never discover it mid-way.
**Why:** "giờ phải tạo hả" (talkx 2026-11-27) after a change silently required new console setup.
**Source:** chat:GOTOX-INC-talkx-apps 2026-11-27 · mem:build-mobile-apps-vibex/vibex-function-env-required.md

### R-SAFETY-2 · roles: dev, qa
**Rule:** Before a deploy or schema change, compare local vs origin vs live. The user codes on several machines and live can be ahead of the repo.
**Why:** Live Supabase/Hosting were ahead of the local main branch.
**Source:** mem:puzzle-game/live-db-ahead-of-repo.md

### R-SAFETY-3 · roles: qa, dev
**Rule:** Ask before creating test accounts on production, uninstalling apps from real devices (wipes login data) or installing builds on the user's own phone.
**Why:** Prod test accounts can send pushes to real players; the user tests on their own devices.
**Source:** mem:puzzle-game/live-db-ahead-of-repo.md · mem:puzzle-game/draw-land-project.md

### R-SAFETY-4 · roles: all
**Rule:** Never write passwords, tokens or keys into files, memory or reports; mask them (`ab12…9f`). If the user pastes a key into chat, remind them to revoke it. (Guard G3)
**Why:** Standing user preference on secrets.
**Source:** mem:elib-mobile/user-profile-dita.md

### R-SAFETY-5 · roles: dev, architect
**Rule:** Identifiers that can never change (product IDs, bundle IDs, DB keys) carry no values that can change, such as prices.
**Why:** Price-named IAP product IDs became wrong after a price change.
**Source:** mem:build-mobile-apps-vibex/iap-product-id-naming.md

### R-SAFETY-6 · roles: all
**Rule:** Outward actions (push, deploy, publish, store upload, sending messages, paid API calls) need the user's yes for that exact action; one yes covers one action. (Guard G7)
**Why:** Pushing a config file to main started a release build on CI by itself.
**Source:** mem:build-mobile-apps-vibex/mobile-build-harness.md

### R-COMM-1 · roles: all
**Rule:** Talk to the user in Vietnamese, short and direct. Agent files, briefs and code comments in English unless the file already uses another language; `console.*` logs in English.
**Why:** "system prompt tiếng anh, trả lời tiếng việt".
**Source:** mem:youtube-agents/user-language.md · mem:build-mobile-apps-vibex/console-logs-english.md

### R-COMM-2 · roles: manager
**Rule:** Durable notes go into a .md file in the project repo (a runbook or `.team/DECISIONS.md`), not only into one agent's private memory (Claude, Gemini, Codex…) or a temp folder.
**Why:** "bỏ vào trong project này đi chứ để trong claude chi" (vibex-apps-prod 2026-12-01).
**Source:** mem:build-mobile-apps-vibex/notes-go-in-git.md · chat:GOTOX-INC-vibex-apps-prod 2026-12-01

### R-COMM-3 · roles: all
**Rule:** Translate or convert only the surface that was asked for (console logs → English leaves comments and UI text alone).
**Why:** A log translation also rewrote comments and Korean UI strings.
**Source:** mem:build-mobile-apps-vibex/console-logs-english.md

### R-COMM-4 · roles: manager
**Rule:** "dừng", "pause" or "stop" means stop now: dispatch nothing new, stop running workers, report where things stand, and wait.
**Why:** Work kept going after "dừng lại đi" / "pause lại đi" in the bookas migration.
**Source:** chat:bookas 2026-11

### R-COMM-5 · roles: manager
**Rule:** The final report lists changed files (uncommitted), tests as pass/fail/chưa chạy, "Manager tự quyết", "Bạn đã chốt", open items, and a suggested commit message without trailers.
**Why:** The user's milestone reports always need files, tests, unverified items and decisions.
**Source:** mem:card-optimizer/milestone-workflow.md · mem:build-mobile-apps-vibex/mobile-build-harness.md

### R-TEAM-1 · roles: manager
**Rule:** Briefs are self-contained. The worker sees only its brief and the repo: give paths and ids, not file contents, in 40 lines or fewer. (Guard G10)
**Why:** "the prompt must be self-contained" had to be repeated 4+ times.
**Source:** mem:build-mobile-apps-vibex/vibex-prompt-self-contained.md

### R-TEAM-2 · roles: all
**Rule:** The checker is never the fixer. qa, reviewer, security and designer report OWNER + FIX; the owner fixes; the original checker re-checks. At most 2 rounds per error, then ask the user.
**Why:** The user's harness design: independent checks, no self-grading.
**Source:** mem:build-mobile-apps-vibex/mobile-build-harness.md

### R-TEAM-3 · roles: all
**Rule:** Token discipline: every turn re-sends the whole context, so batch independent reads into one turn, read a needed file once (whole if ≤ ~300 lines, else `grep -n` then all the ranges together), never re-read what is already in context, read logs via tail/grep, and redirect long commands to `$RUN/logs/`.
**Why:** 148M cache-read tokens over two runs; kit docs were 32% of everything read. 2026-12-02 talkx run: workers made ~1 tool call per turn and re-read the same file in slices (push.js 53×); one architect alone read 6.6M cached tokens over 68 turns.
**Source:** mem:build-mobile-apps-vibex/mobile-ci-prompts-library.md

### R-TEAM-4 · roles: manager
**Rule:** The manager never reads code or logs to double-check a worker; if a reply is unclear, ask that worker (SendMessage). After compaction, run `team.mjs brief` instead of re-reading files.
**Why:** Orchestrators that read everything burn context and drift from their role.
**Source:** mem:build-mobile-apps-vibex/mobile-build-harness.md

### R-TEAM-5 · roles: dev, qa
**Rule:** Run expensive verification (full build, emulator, install) once per wave, not once per agent, and never install dependencies "to try something".
**Why:** A bootstrap agent stalled 44 minutes writing unit tests and installing dependencies.
**Source:** mem:build-mobile-apps-vibex/mobile-ci-prompts-library.md

### R-TOOL-1 · roles: dev, qa
**Rule:** Use `npm ci` or frozen installs; `npm install` rewrites lockfiles. Adding a dependency needs a reason and the user's yes. (Guard G8, G9)
**Why:** `npm install` after a prod merge dirtied the lockfile and dropped peer deps.
**Source:** mem:lh-dori77-platform-fe/npm-install-sua-lockfile-sau-merge-prod.md

### R-TOOL-2 · roles: dev, qa
**Rule:** In scratch copies, clone node_modules with `cp -c -R`, never symlink it, and strip the `.git` file from copied worktrees, or the copy becomes a live checkout that can push.
**Why:** A symlinked copy let pnpm prune the real store; a copied `.git` file made a scratch copy pushable.
**Source:** mem:build-mobile-apps-vibex/scratch-node-modules-clone.md · mem:build-mobile-apps-vibex/mobile-ci-prompts-library.md

### R-TOOL-3 · roles: dev, qa
**Rule:** Look for scripts that commit or push on their own (e.g. keystore setup) and never run them in the real repo.
**Why:** `mobile-ci setup` in the repo committed the keystore and ran `git push`.
**Source:** mem:build-mobile-apps-vibex/local-debug-keystore-autopush.md

### R-TOOL-4 · roles: qa
**Rule:** Launch Android apps with `adb shell am start -n <pkg>/<activity>`, never `monkey`, which may tap randomly. (Guard G6)
**Why:** A monkey launch tapped randomly and switched the app language.
**Source:** mem:build-mobile-apps-vibex/adb-monkey-launch-random-tap.md

### R-TOOL-5 · roles: all
**Rule:** macOS shell traps: no `timeout` command; bash 3.2 (no mapfile, declare -A, ${x,,}); zsh does not word-split `$VAR`; under pipefail never use `grep | grep -q`.
**Why:** Each of these broke a script or a pipeline check in past runs.
**Source:** mem:build-mobile-apps-vibex/mobile-ci-pipefail-sigpipe.md · mem:build-mobile-apps-vibex/mobile-build-harness.md

### R-TOOL-6 · roles: manager
**Rule:** Agents created or changed mid-session load only after the session reloads. Tell the user to reload instead of assuming the new agent is live.
**Why:** New mb-* agents were not found until a reload.
**Source:** mem:build-mobile-apps-vibex/mobile-build-harness.md

### R-DESIGN-1 · roles: designer
**Rule:** Bold, distinctive design: nothing that looks like generic "AI" UI or default Material. Show a mockup for the user's approval before dev builds a large UI.
**Why:** "UI hiện tại nó AI quá" (draw-land); the user finds minimal UI boring.
**Source:** mem:porfolio/bold-design-preference.md · mem:puzzle-game/zombie-rush-project.md

### R-DESIGN-2 · roles: designer
**Rule:** Each app gets its own new assets (models, illustrations, store shots); never reuse another app's cast. Assets must be free to use and licensed.
**Why:** Store shots reused another app's models.
**Source:** mem:build-mobile-apps-vibex/store-shot-cast-per-app.md

### R-VERIFY-9 · roles: manager
**Rule:** Before the first brief, read the live branch (git branch --show-current) and name the app from it; never from the session-start git snapshot.
**Why:** The snapshot said apps/zombie-stair but the repo was already on apps/dogmate, so the architect was briefed for the wrong app. (2026-12-07)
**Source:** "ủa.. project này là dogmate ai mà. sao lại test zombiestair ???" (2026-12-07)

### R-TEAM-6 · roles: manager
**Rule:** Việc phải ghi vào worktree/thư mục khác ROOT (vd port sang nhánh prod ở worktree riêng của user): trước khi dispatch dev, bảo user mở phiên /team:lead tại thư mục đó; guard G5 chặn ghi ngoài ROOT. Worktree riêng của run (`.team/worktrees/<run>`, DEC-G-038) thì worker ghi bình thường
**Why:** dev bị chặn 12/12 Edit vào vibex-apps-prod, tốn một lượt dev (2026-12-07)
**Source:** incident: .team/runs/20261207-1558-port-qua-production-vibex-aladdinx-doi-d/dev/S1.md (dev-2, 2026-12-07)

### R-TEAM-7 · roles: manager, architect
**Rule:** Work that must happen in another git worktree (not the run's own `.team/worktrees/<run>`) is handed off to a session opened in that worktree; never dispatch workers to write there from this session
**Why:** The guard's ROOT is the session's own worktree and team.mjs worker has no cwd option, so a dev dispatched to another worktree is blocked at its first write (one wasted dispatch) (2026-12-10)
**Source:** incident: /Volumes/ExtremeSSD/zombierush/.team/runs/20261210-1045-review-giao-dien-model-nhan-vat-nhin-rat/handoff-artspike.md (dev-5 blocked, 2026-12-10)

### R-DESIGN-3 · roles: designer, dev
**Rule:** When redesigning characters or icons, put each changed part side by side with the previous release at real play size, and justify or remove any new bump, notch or silhouette detail the old one did not have
**Why:** Zombie Climb 2D redesign: the 3/4-view nose bump on the face edge passed the spec checks and review-ui, and the user spotted it on the device (2026-12-11)
**Source:** "fix luôn chỗ này cái mũi hay gì?? đang không hợp lý, kiểm tra so với version cũ" (2026-12-11)
