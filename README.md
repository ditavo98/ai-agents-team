# ai-agents-team: đội AI cho mọi coding agent

Một **manager** nhận task từ bạn, hỏi bạn khi chưa rõ, rồi giao việc cho 6 worker. Mỗi worker bị khóa đúng vai.
Chạy được trên **Claude Code, Gemini CLI, Codex (GPT)**, và agent bất kỳ chạy được lệnh shell (Antigravity, Cursor, …).

| Vai | Làm | Không bao giờ |
|---|---|---|
| **manager** (`/team:lead`, luồng chính) | hỏi bạn, chia việc, giữ trạng thái, báo cáo | đọc/sửa code, chạy build/test |
| architect | đọc code, viết PLAN (subtask, file, tiêu chí nghiệm thu) | sửa code |
| dev | code đúng subtask, diff nhỏ nhất | git write, sửa ngoài phạm vi, thêm lib chưa duyệt |
| qa | chạy test/build, viết test, báo PASS/FAIL/CHƯA CHẠY | sửa code sản phẩm |
| designer | spec UI + mockup HTML để bạn duyệt, 3 hướng thiết kế (MODE direction), audit UI kiểu AI, soát UI | sửa code sản phẩm, chạy lệnh sinh/ghi file (DEC-G-037) |
| reviewer | soát logic của diff sau qa (bug logic, hành vi bị mất), chỉ ra OWNER + FIX | sửa, chạy lệnh sinh/ghi file (DEC-G-037) |
| security | soát secrets, auth, injection, dependency | sửa, chạy lệnh sinh/ghi file (DEC-G-037) |

Kèm theo:
- **Làm theo stack của dự án**: `init` tự nhận ra dự án là Flutter, JS, Rust hay Python và đặt quy trình theo đó
  (lệnh, file sinh tự động cần khoá, file secret, chỗ viết test, hướng dẫn riêng cho từng vai). Xem mục "Theo stack".
- **Lint rules** chặn bằng máy (hook `guard.mjs`, G1–G10).
- **Luật phán đoán** rút từ lỗi cũ (`knowledge/RULES.md`, 54 luật).
- **Sổ quyết định** (`knowledge/DECISIONS.md` + `.team/DECISIONS.md` mỗi dự án), để không hỏi lại điều đã chốt.

Phần lõi (`team.mjs`, playbook, CONTRACT, 6 vai, `knowledge/`) giống nhau trên mọi agent. Khác biệt giữa các agent
nằm gọn trong `plugins/team/scripts/lib/hosts.mjs`.

## Chạy trên agent nào

| Agent | Gọi manager | Worker chạy bằng | Guard chặn bằng máy |
|---|---|---|---|
| Claude Code | `/team:lead …` (plugin) | subagent `team:*` | đủ G1–G10 |
| Gemini CLI | `/team:lead …` (extension) | `gemini -p` headless, qua `team.mjs worker` | G1–G9 qua hook của extension; G10 do `team.mjs worker` kiểm |
| Codex (GPT) | `/prompts:team-lead …` | `codex exec`, qua `team.mjs worker` | không có hook; G10 do `team.mjs worker` kiểm; worker chạy trong sandbox của Codex (vai chỉ-đọc: `read-only`) |
| Agent khác | skill `team-lead` hoặc đoạn AGENTS.md | CLI nào ở trên mà máy có cài | không |

Worker chạy bằng CLI mang vai trong biến môi trường `TEAM_ROLE`, nên hook guard của host đó vẫn khóa đúng làn.
`team.mjs worker` **từ chối chạy** khi host chưa cài guard (Claude/Gemini), trừ khi bạn đồng ý `--unguarded`.

## Cài đặt (mỗi máy, một lần)
Cần Node ≥ 20. Bước chung:
```bash
git clone <repo> "$REPO"            # hoặc git pull nếu đã có
node "$REPO/plugins/team/scripts/team.mjs" setup --home "$REPO/knowledge"
```
`$REPO` là thư mục repo trên máy bạn. Sau đó cài cho agent bạn dùng (cài nhiều agent cùng lúc cũng được):

**Claude Code**
```bash
claude plugin marketplace add "$REPO"
claude plugin install team@ai-agents-team
```
Mở session mới hoặc reload cửa sổ VS Code (agent/plugin mới chỉ load khi reload). Nếu thiếu lệnh `claude`, dùng binary
trong extension VS Code: `~/.vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude`.

Plugin kèm 3 skill `/team:design-direction`, `/team:unslop`, `/team:frontend-design` (Claude tự gọi được). Máy đã có bản
cá nhân hoặc bản sync cùng tên thì cả hai bản đều được load, và gõ `/unslop` trần sẽ chạy bản cá nhân. Muốn chỉ giữ bản
plugin, bạn tự thêm `"skillOverrides": {"unslop": "off", "frontend-design": "off"}` vào `~/.claude/settings.json` và tắt
plugin sync `design-direction` trong `/plugin` (`skillOverrides` không ẩn được skill của plugin; đội không sửa settings
của bạn). Đang mở run `/team:lead` thì đừng gọi `/team:design-direction` hay `/team:unslop`: session đó là manager, guard
chặn đọc và sửa code nên skill dừng giữa chừng. Trong run, để manager giao designer; muốn dùng skill thì gọi ngoài run.

**Gemini CLI**
```bash
node "$REPO/plugins/team/scripts/team.mjs" install gemini      # tạo extension ở ~/.ai-agents-team/hosts/gemini
gemini extensions link ~/.ai-agents-team/hosts/gemini
```
Khởi động lại `gemini`, kiểm `/extensions` có `ai-agents-team` và `/hooks` có `team-guard`. Không thấy `team-guard` nghĩa là
guard chưa chạy: đội vẫn làm việc nhưng chỉ dựa vào luật.

**Codex**
```bash
node "$REPO/plugins/team/scripts/team.mjs" install codex       # ghi ~/.codex/prompts/team-lead.md
```
Lệnh in thêm một đoạn để dán vào `AGENTS.md` nếu muốn Codex nhận ra "team lead: …" trong chat thường.

**Agent khác** (đọc được Agent Skills hoặc AGENTS.md/GEMINI.md):
```bash
node "$REPO/plugins/team/scripts/team.mjs" install skill --out <thư mục skills của agent>   # skill "team-lead"
node "$REPO/plugins/team/scripts/team.mjs" install agents-md                               # in đoạn để dán vào AGENTS.md
```
Agent này cần ít nhất một CLI worker (claude, gemini hoặc codex) trên máy; đặt nó trong `workers.default` (xem dưới).

Cập nhật sau khi sửa repo (hoặc `git pull` trên máy khác):
```bash
claude plugin marketplace update ai-agents-team && claude plugin update team@ai-agents-team   # Claude Code
node "$REPO/plugins/team/scripts/team.mjs" install gemini                             # Gemini: ghi lại extension
```
`knowledge/` được đọc trực tiếp từ repo (qua `setup --home`), nên luật và quyết định mới có hiệu lực ngay trên mọi agent.

### Dùng trên nhiều máy
Nội dung luật và quyết định nằm trong `knowledge/` của repo này. Dòng `Source: mem:…` chỉ ghi bài học được rút từ đâu,
code không đọc nó, nên máy khác không cần memory của máy này. Hai điều cần nhớ:
- **Máy mới phải `git clone` + `setup --home`.** Nếu quên, hoặc ổ chứa repo chưa được mount, manager được cảnh báo
  ngay khi gõ `/team:lead` (và trong `start`/`brief`); worker trả `STATUS: warn`. Đội không còn âm thầm chạy mà
  không có luật.
- **Bài học mới chỉ ở máy vừa ghi** cho đến khi commit + push repo này, rồi `git pull` ở máy kia. Đội không tự commit,
  nhưng `brief` và `end` báo khi có luật hoặc quyết định chưa commit, chưa push, hoặc chưa pull. Cuối mỗi run, manager
  hỏi bạn có commit + push không.
```bash
node "$REPO/plugins/team/scripts/team.mjs" knowledge   # đang đọc từ đâu, còn gì chưa sang máy khác, lệnh để đẩy lên
```

## Dùng
```
/team:lead thêm nút đăng xuất vào header        # task mới (Codex: /prompts:team-lead …)
/team:lead status                               # trạng thái run đang chạy
/team:lead resume                               # tiếp tục run dở của phiên này (resume <run> để nhận run khác)
/team:lead end                                  # đóng run
/team:lead report                               # Daily Report hôm nay của mọi project trên máy (hoặc nhắn "report cuối ngày")
/team:lead report 18/12                         # report của ngày 18/12 gần nhất
```
Luồng chạy:
1. **Lần đầu trong repo:** manager chạy `init` (tự nhận stack và điền sẵn config), architect soát lại và chỉ đề xuất phần cần sửa, bạn xác nhận.
2. **Làm rõ:** manager tra sổ quyết định trước, chỉ hỏi bạn điều chưa có (tối đa 4 câu/lần).
3. **Chọn cỡ đội** (mỗi worker là một context mới, đọc lại code từ đầu, nên càng ít worker càng ít token):
   - **S** (1 thay đổi, ~1–3 file): dev → qa. Manager tự viết plan 2–4 dòng, không gọi architect.
   - **M** (nhiều subtask hoặc chưa biết sửa ở đâu): architect → dev → qa → reviewer. Reviewer chỉ được gọi khi thay đổi
     đụng logic, trạng thái hoặc viết lại code, và chạy sau khi qa xong.
   - **L** (nhiều module, màn hình mới, migration, release): cả đội.
   - Đụng auth, input, secret, thanh toán, endpoint hoặc thêm thư viện thì thêm security, bất kể cỡ nào. Bạn luôn có thể yêu cầu chạy cả đội.
4. **Bạn duyệt 1 lần** ("chạy đi"), sau đó đội chạy đến cuối theo cỡ đã chọn.
5. **Dừng giữa chừng** chỉ khi gặp việc bắt buộc hỏi: deploy, xoá dữ liệu, cài lib, secret, đổi schema, 2 hướng ngang nhau.
6. **Ship:** commit nhánh của task, merge `<base>` mới nhất vào, push nhánh đó, mở PR vào `<base>` (xem "Mỗi task một worktree, xong thì mở PR").
7. **Báo cáo tiếng Việt:** link PR, test pass/fail/chưa chạy, conflict đã giải (nếu có), "Manager tự quyết", "Bạn đã chốt".

Đội **không merge PR** và không push gì khác nhánh của task nếu bạn chưa đồng ý. Nói "dừng" thì manager dừng ngay
(Claude: TaskStop; CLI worker: `team.mjs kill --all`).

### Mỗi task một worktree, xong thì mở PR
- `start` tạo cho mỗi run một git worktree riêng ở `.team/worktrees/<run>` trên nhánh `team/<run>`, cắt từ **nhánh mà
  thư mục chính đang đứng** (vd `main`, hay `apps/dogmate` với repo mỗi app một nhánh). Đổi bằng `start --base <nhánh>`
  hoặc `config --set git.base='"main"'`. Worker chỉ đọc, sửa, build và test trong worktree đó; guard chặn họ đụng file
  project ở thư mục chính (của bạn) và worktree của run khác. Các task không trộn thay đổi vào nhau, cũng không trộn vào
  việc bạn đang làm dở.
- Thay đổi chưa commit ở thư mục chính **không** có trong worktree; `start` báo ra để manager hỏi bạn.
- File bị git-ignore mà build cần (`.env`, `android/key.properties`…): liệt kê trong `git.copy`, `start` chép sang
  worktree (chép, không đọc nội dung).
- Xong việc, manager chạy `team.mjs ship --message "…"`:
  1. commit mọi thay đổi trong worktree, trừ file secret và output build chưa track;
  2. fetch rồi merge `<remote>/<base>` mới nhất vào nhánh task (merge, không rebase, nên không bao giờ cần force push);
  3. **conflict → base thắng**: merge dừng giữa chừng *trong worktree của task*, dev (MODE `merge`) giữ code của base rồi
     áp lại phần của task lên trên, qa kiểm lại tiêu chí của task trên cây đã merge, rồi `ship` lần nữa. `ship` từ chối
     push khi chưa có lượt qa ok sau conflict. Thư mục chính và nhánh base không bị đụng tới;
  4. base merge sạch nhưng sửa trùng file với task → cũng phải qua một lượt qa trước khi push;
  5. push nhánh `team/<run>` và mở PR vào `<base>` bằng `gh` (PR đang mở thì chỉ push thêm). Không có `gh`/remote thì
     báo tên nhánh để bạn tự mở.
- **Chạy song song bao nhiêu task cũng được**: mỗi task là một `/team:lead <task>` ở một phiên riêng (một tab chat mới,
  một terminal mới). Mỗi phiên quản một run, mỗi run một worktree và một nhánh riêng, tách từ nhánh bạn đang đứng, xong
  thì mở PR riêng về lại nhánh đó. Phiên và các subagent của nó nhận ra run của mình qua session id, worker CLI qua
  `TEAM_RUN`. Guard không cho worker của run này đụng worktree của run khác, và lời duyệt (`approve`) của run nào chỉ
  dùng cho run đó. Các PR song song đụng nhau thì cùng luật trên: PR nào vào base trước, PR sau ship lại và base thắng.
- PR bị conflict sau này (base chạy tiếp): `/team:lead resume <run>` rồi ship lại, cùng vòng trên.
- Worktree được giữ khi PR còn mở; `team.mjs worktree list` để xem, `team.mjs worktree prune` xoá các worktree sạch có
  PR đã merge.
- `git.auto_pr: false`: mỗi lần push cần bạn duyệt (`approve push`). `git.worktree: false` hoặc `start --no-worktree`:
  làm thẳng ở thư mục chính, không commit, như trước đây.

### Báo cáo cuối ngày (Daily Report)
`/team:lead report` (hoặc nhắn "report cuối ngày", "daily report"; Codex: `/prompts:team-lead report`) gom việc trong
ngày của **mọi project có `.team/` trên máy**, không chỉ repo đang mở, rồi trả một khối để copy (DEC-G-041):
```
Daily Report 21/12:
- (App) [MyApp] Release version 2.3 after store review asked for account deletion: add in-app account deletion, update privacy policy, bump build to 2.3.0 (Due date 21/12, Done)
- (App) [Shop] Fix wrong cart total because discounts were applied twice: apply each discount once, round per line, add tests for mixed carts (Due date 21/12, In Progress)
```
- **Mỗi task một dòng**: một run `/team:lead`, hoặc một nhánh gom các commit trong ngày của bạn không thuộc run nào.
  Run mở từ hôm trước chỉ lên report khi trong ngày có làm tiếp (phase, worker, ship, commit trên nhánh của run…).
  Run đã huỷ không lên, trừ khi được `resume` lại. "Trong ngày" tính theo giờ máy, từ 00:00 tới 24:00. Due date = ngày của report.
- **Done / In Progress** (DEC-G-043, DEC-G-045): run Done khi đã kết thúc ok và đã mở PR (chưa cần merge); run không có worktree,
  không có gì để ship, hoặc repo không có remote (ship chỉ commit local) thì chỉ cần kết thúc ok. Run đang chạy, đang
  chờ, hoặc kết thúc mà chưa có PR (ngoài các trường hợp trên) là In Progress.
  Nhánh commit Done khi là nhánh base hoặc đã merge vào base (`<base>` local hoặc `<remote>/<base>`), còn lại In Progress.
  Riêng worktree dùng chung repo (vd mỗi app một worktree trên nhánh `apps/<tên>` sống lâu, không bao giờ merge vào main):
  dòng commit của nhánh đang đứng Done khi mọi commit trong ngày của nó đã có trên `<remote>/<nhánh>` (đã push), còn
  commit nào chỉ ở local thì In Progress. Ngoại lệ: worktree đứng trên trunk (vd main) dùng luật base ở trên (Done kể
  cả khi chưa push). Project tự đặt `git.base` sang nhánh khác thì luật push không áp: dòng đó In Progress cho tới khi
  nhánh được merge vào base; nếu base đó là trunk (vd main) thì merge xong commit rời khỏi dòng của app, không thành
  Done (chỉ còn hiện ở checkout của trunk, nếu checkout đó cũng được đăng ký).
- **Commit của bạn** = email tác giả trùng `git config user.email` của repo. Commit làm trên nhánh của một run thuộc
  dòng của run đó và đưa run lên report ngày có commit; commit ship/merge PR của run thì chỉ bị loại khỏi nhóm commit. Commit làm thẳng trên base
  (đường first-parent của base) vào dòng của base. Commit vào base qua một merge thuộc nhánh đã merge chứa nó; không có
  nhánh như thế thì cũng vào dòng của base.
- **Title** (DEC-G-044): lúc report, manager viết cho mỗi dòng một câu tiếng Anh (khoảng 15–35 từ) nói đã làm gì, vì
  sao (nguyên nhân) và các xử lý chính. Nguồn: với run là `task:`, `plan:` (mục "Tóm tắt cho bạn" của PLAN.md), `ship:`;
  với nhánh commit là subject, body của commit và các file tài liệu (`.md`…) mà commit trong ngày thêm hoặc sửa (đọc
  bằng `git show`, chỉ đọc). Nguồn không nói nguyên nhân thì bỏ phần đó, không đoán; title không chứa tên project, ngày,
  trạng thái, ID, đường dẫn, key hay secret. `start --title "Add logout button"` (2–8 từ, đổi bằng `set title "…"`) chỉ
  là tên ngắn của run, một nguồn để viết title. Manager không thêm, bỏ, gộp dòng và không sửa nhãn, Due date hay trạng
  thái: CLI đã tính sẵn.
- **Nhãn** `(Category) [Name]` (DEC-G-044): category mặc định là App. Name là tên app lấy từ file cấu hình của app, nguồn
  đầu tiên có giá trị: `APP_NAME` trong `mobile-ci/mobile.config.sh`, `appName` của Capacitor (`capacitor.config.*`),
  `expo.name`/`displayName` trong `app.json`, `CFBundleDisplayName` trong `Info.plist` của iOS, `app_name`/`android:label`
  của Android, `productName` trong `package.json`; không có thì là tên thư mục repo. Tìm ở gốc repo và ở thư mục app của
  stack (`stack.dir`). Sửa cho từng project (chạy trong project đó): `team.mjs config --set report.name='"MyApp"'`,
  `--set report.category='"Tool"'` (repo không phải app, vd tool hay web).
- **Worktree dùng chung một repo** (thư mục là linked worktree, hoặc một project đăng ký khác dùng chung repo đó; vd mỗi
  app một worktree trên nhánh `apps/<tên>`): mỗi project chỉ đọc nhánh đang đứng lúc chạy report và nhánh các run của
  chính nó, bỏ các commit đã có trên trunk (nhánh mà `<remote>/HEAD` trỏ tới, không có thì main/master), nên commit
  của một app không còn lặp sang dòng của app khác. Worktree đang detached HEAD thì chỉ có run, kèm một `NOTE`.
- **Danh sách project** nằm ở `~/.ai-agents-team/projects.json`; `init` và `start` tự thêm project của mình. Project đã
  `init` trước bản 0.10.0 thì quét **một lần**. Danh sách trống thì manager hỏi bạn thư mục chứa repo rồi tự quét.
  ```bash
  team.mjs projects scan ~ /Volumes/<ổ>    # tìm thư mục có .team/ (sâu 4 cấp, --depth 1-8; bỏ thư mục ẩn, node_modules, Library)
  team.mjs projects                        # liệt kê: ok | missing | no .team/
  team.mjs projects add [<path>] · projects remove <path>
  team.mjs report --date 18/12             # dữ liệu thô của report (manager gọi lệnh này; dd/MM hoặc dd/MM/yyyy)
  ```
  Project mất thư mục (ổ chưa mount, đã xoá) hiện `SKIP` kèm lệnh `projects remove`; repo không phải git hoặc thiếu
  `user.email` chỉ liệt kê run.
- Report chỉ đọc: không fetch, không gọi `gh`, không giao việc cho worker, không đụng run đang chạy.

### Đội trộn nhiều model
Giao một vai cho agent khác trong `.team/config.json`, ví dụ manager chạy trên Claude còn review do GPT và Gemini làm
(một "con mắt" độc lập thật sự):
```json
{ "workers": { "reviewer": "codex", "security": "gemini" } }
```
Khóa là tên vai hoặc `default`; giá trị là `claude | gemini | codex`. Vai không có trong `workers` chạy trên agent của manager.
Các lệnh manager dùng khi worker chạy bằng CLI:
```bash
team.mjs worker <vai> --key dev:S1 --brief-file RUN/briefs/dev-S1.md --bg   # chạy nền
team.mjs wait dev:S1 dev:S2                                                # chờ (tối đa 8 phút/lần) và in §R
team.mjs workers                                                           # danh sách + trạng thái
team.mjs kill <key> | --all                                                # dừng
```
Mỗi worker để lại `RUN/workers/<key>.{brief.md,log,reply.md}`.

Trên Claude Code, hook tự ghi trạng thái từng subagent vào `RUN/workers/<key>.json` (lúc giao việc và lúc nó trả
khối §R), nên manager không tốn thêm lượt nào để ghi sổ; `team.mjs brief` hiện `RUNS: dev:S1=done(ok) id=…` và NEXT
của câu trả lời gần nhất. Worker chạy bằng `claude -p` chỉ được nạp tool của vai (`--tools`), không nạp MCP server
hay skill của máy (`--strict-mcp-config --disable-slash-commands`); hook guard vẫn chạy.

### Đo và giảm token
```bash
node team.mjs usage            # chi phí từng worker của run (đọc transcript Claude Code): $ theo giá niêm yết, cache, gợi ý
node team.mjs usage --short    # 1 dòng, manager đưa vào báo cáo cuối run
```
Giá lấy theo từng model và TTL cache (bảng giá ở `lib/usage.mjs`). Nếu bạn dùng gói subscription thì con số quy ra
hạn mức chứ không phải tiền, nhưng tỷ lệ giữa các phần vẫn đúng.

Run thật đầu tiên (talkx, cỡ M, 6 subtask, khoảng $21 theo giá niêm yết): output 38%, đọc cache 34%, ghi cache 28%;
worker chiếm khoảng 90%. Cache tự nó chạy tốt (0 lần hết hạn; manager dùng TTL 1 giờ, worker dùng TTL 5 phút).
Phần tốn nằm ở chỗ cache không giúp được:
- **Nhiều lượt × context lớn** (đọc cache): worker gần như mỗi lượt chỉ gọi 1 tool. CONTRACT §11 (R-TEAM-3): gộp
  các lần đọc vào một lượt; file ≤ ~300 dòng thì đọc một lần cả file; không đọc lại.
- **Worker không dùng chung cache với nhau** (ghi cache): mỗi worker ghi bản riêng của cùng một đống code. Vì vậy:
  chọn cỡ đội S/M/L, `team.mjs plan S2` chỉ in phần của worker đó, và dùng lại worker đã đọc code qua SendMessage
  (`brief` hiện `ctx=… idle=…m`; nghỉ dưới 5 phút thì cache còn ấm, xem playbook §3).
- **Lệnh chạy quá 5 phút làm hết cache của worker:** CONTRACT §12 cho lệnh có thể quá ~3 phút chạy nền và kiểm
  mỗi ≤ 3 phút.

**Model:** qa và security chạy Sonnet (`model: sonnet` trong file agent); designer khi soát UI được giao với
`model: "sonnet"`; architect, dev, reviewer dùng model của manager.

### Thiết kế UI (designer)
- **Design kit** `plugins/team/design-kit/` (`directions.md`, `web.md`, `flutter.md`, `unslop.md`): file thường, designer đọc theo đường dẫn `onboard` in ra, nên chạy trên mọi agent.
- **MODE `direction`** (app chưa có giao diện/brand riêng, hoặc bạn đòi đổi phong cách): 3 hướng khác hẳn nhau, mỗi hướng một preview HTML; bạn chọn cùng lúc duyệt plan.
- Sau khi bạn chọn: manager ghi `team.mjs design-history add …` (`knowledge/DESIGN-HISTORY.md`, lần sau tránh lặp 3 hướng gần nhất; xem bằng `team.mjs design-history`), designer viết `DESIGN.md`, dev chép vào gốc app và ghi file token.
- **Polish / làm bớt "AI"** một màn hình có sẵn: designer `spec` kèm audit theo `unslop.md` → dev → qa chụp → designer `review-ui`. `DESIGN.md` của dự án được ưu tiên hơn mặc định của `unslop.md`.
- `unslop.md` adapted from [unslop](https://heydamir.design/unslop) by Damir Sokolovsky, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Plugin kèm 3 skill `/team:design-direction`, `/team:unslop`, `/team:frontend-design` (chỉ Claude Code); designer preload `team:frontend-design`. Trên Gemini/Codex designer dùng design kit.
- `plugins/team/skills/unslop/`: chép nguyên văn [unslop](https://heydamir.design/unslop) của Damir Sokolovsky, không sửa, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); `LICENSE` nằm trong thư mục.
- `plugins/team/skills/frontend-design/`: lấy từ [anthropics/skills](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design) @ `c82f95b` (Anthropic), không sửa, Apache-2.0; kèm `LICENSE.txt`.
- `plugins/team/skills/design-direction/`: của tác giả repo (không phải bên thứ ba); lịch sử hướng thiết kế ghi qua `team.mjs design-history`, không ghi vào thư mục skill (thư mục plugin bị thay mới mỗi lần update).
- Bài nghiên cứu nền: `docs/design.md`.

## Theo stack của dự án (`plugins/team/scripts/lib/stacks.mjs`)
`init` đọc repo, nhận stack rồi ghi `stack` cùng các giá trị mặc định vào `.team/config.json`. `team.mjs detect` chạy lại
bước nhận diện mà không đổi gì (`--out f.json` để áp bằng `config --from f.json`). Dự án đã `init` từ trước mà chưa có
`stack` thì `onboard`/`brief` tự nhận stack lúc chạy.

Mỗi worker nhận một mục `## Stack` trong `onboard`, ghi cách build, test, kiểm và chạy app trên đúng stack đó. Mục này
được ưu tiên hơn các ví dụ chung trong file vai.

| | Flutter | JS/TS |
|---|---|---|
| Nhận diện | `pubspec.yaml` có `sdk: flutter` ở gốc, hoặc app trong thư mục con (sâu tối đa 2 cấp) | `package.json` ở gốc |
| Lệnh | `flutter pub get --enforce-lockfile`, `flutter test`, `flutter analyze`, `flutter build apk --debug --flavor <đầu tiên> -t lib/main_<flavor>.dart`, `dart run build_runner build`; tự thêm `cd <app> && ` và `fvm ` khi cần | lệnh từ `scripts`, cài bằng `npm ci` / `--frozen-lockfile` |
| Khoá file sinh (G4) | nhóm theo header `GENERATED CODE - DO NOT MODIFY BY HAND` / `DO NOT EDIT`: `**/*.g.dart`, `**/*.freezed.dart`, `lib/generated/**` (flutter_intl), output gen-l10n, `firebase_options.dart` của FlutterFire; chỉ dùng glob khi không có file viết tay trùng đuôi | do architect đề xuất |
| Secret thêm | file `--dart-define-from-file`, thư mục `dart_defines/`, `env/` | |
| Làn qa | `**/test/**`, `**/integration_test/**`, `**/test_driver/**`, `**/*_test.dart` | mặc định |
| Vai được dặn | dev: theo state/routing/DI sẵn có, chạy codegen sau khi sửa class có annotation, `dart analyze`, `mounted` sau `await`; qa: không bao giờ `flutter run`, build → `adb install -r` → `am start`, simulator iOS, không `flutter install`; reviewer/security/designer: theo Flutter | `node --check`, `tsc --noEmit`, `npm audit` |

### Bản đồ code (graphify, chỉ JS/TS)
Trên dự án JS/TS có cài [graphify](https://github.com/Graphify-Labs/graphify), worker hỏi "code này nằm ở đâu, ai dùng nó"
qua một graph thay vì grep cả repo. Graph chỉ là bản đồ: worker vẫn phải mở đúng đoạn code để dẫn `file:line`, và grep lại
trước khi kết luận về mọi nơi gọi.

```bash
uv tool install graphifyy          # cài một lần mỗi máy (hoặc pipx install graphifyy)
team.mjs graph status              # bật hay tắt, vì sao
team.mjs graph query "login google oauth"   # hỏi bằng từ tiếng Anh hoặc tên trong code
team.mjs graph explain "useAuth" · graph affected "useAuth" · graph path "A" "B"
```
- `init` dựng graph **một lần** (khoảng 10 giây với 1.200 file) và giữ luôn ở `.team/state/graph/project/`; từ đó chỉ đọc lại file đã đổi.
  Dự án đã `init` từ trước thì run kế tiếp tự dựng, hoặc chạy lại `init`. Mỗi tuần graph được đọc lại toàn bộ một lần để không sai lệch dần.
- Mỗi run chép graph đó cho worktree của mình (`.team/state/graph/<run>/`, khoảng 1–4 giây) và cập nhật trước mỗi câu hỏi, nên các run
  song song không trả lời lẫn code của nhau. Bản chép bị xoá cùng worktree khi `worktree prune`; graph gốc được giữ lại (chỉ dựng lại từ đầu nếu bạn chuyển repo sang thư mục khác).
- Không có run nào đang chạy thì `graph query` trả lời từ graph gốc. Graph không vào cây code hay PR.
- Chỉ dùng bộ phân tích cú pháp chạy trên máy: không gọi model, không cần key, không gửi code ra ngoài. Không sửa `CLAUDE.md`, không cài git hook.
- Chưa cài graphify: `init` nhắc manager hỏi bạn cài. Không cài, hoặc dựng lỗi: đội làm như cũ. Tắt hẳn: `team.mjs config --set graph=false`.
- **Không bật cho Flutter** (DEC-G-040). Đo 12/2026 với graphify 0.9.130: trong số file import một symbol JS/TS viết tay, graph tìm ra
  khoảng 99%; với class Dart chỉ 15–23% số file dùng nó, nên plan sẽ sót file. Muốn thêm stack thì đo lại rồi sửa `GRAPH_STACKS` trong `lib/graph.mjs`.
- So token trước và sau: `team.mjs usage` in thêm số câu hỏi graph của từng worker.

Thêm stack mới: viết `detect…`, `…Defaults` và `…Guidance` trong `lib/stacks.mjs`, không đụng phần lõi.

## Lint rules chạy bằng máy (`plugins/team/scripts/guard.mjs`)
Chỉ có tác dụng trong session manager và với các worker, **riêng G1 áp cho mọi session**. Chạy trên Claude Code và
Gemini CLI; Codex không có hook nên các mục dưới chỉ là luật (cộng sandbox của Codex).

| Mã | Chặn |
|---|---|
| G1 | commit có `Co-Authored-By` / "Generated with Claude/Gemini/Codex…" (mọi session) |
| G2 | worker ghi git (kể cả `team.mjs ship/worktree/approve`); mọi vai: `push --force`, `--no-verify`, `reset --hard`, `clean -f`, `add -A/.`, `commit -a`, `stash`, `checkout .` |
| G3 | đọc `.env*` (trừ `.env.example`), keystore, `.p12/.pem/.p8`, `key.properties`/`keystore.properties` (mật khẩu ký Android), credentials, `secret_globs` của dự án |
| G4 | sửa tay `protected_paths` của dự án; thông báo chặn chỉ ra cách sửa đúng (`fix_via`) |
| G5 | ghi ngoài làn của vai; worker đọc/ghi/build ở thư mục chính hoặc worktree của run khác khi run có worktree; reviewer, security, designer chạy lệnh sinh hoặc ghi file project (codegen, gen-l10n, build, cài đặt, test, script của project; DEC-G-037); manager đọc/sửa code (cả trong worktree) hoặc chạy build |
| G6 | `sudo`, `curl … \| sh`, cài global (cả `flutter upgrade/channel <x>/config --…`, `dart pub global activate`, `fvm install/use`, `sdkmanager`), `ln -s node_modules`, `adb monkey`, `rm -rf` thư mục không phải build/tmp |
| G7 | push (trừ nhánh của run qua `ship`, DEC-G-039), deploy, publish, `gh pr/workflow/secret`, `adb uninstall`, `flutter install` (gỡ app cũ trước), `shorebird release/patch`, `firebase appdistribution:…`, `flutterfire configure`…: cần token duyệt 1 lần |
| G8 | thêm dependency (`npm i <pkg>`, `pip install`, `flutter pub add`, `fvm flutter pub add`…), **kể cả bằng cách sửa `pubspec.yaml` / `package.json`**: cần token (token của `flutter pub add dio` dùng được cho lần sửa thêm `dio`) |
| G9 | cảnh báo khi lockfile đổi mà không có duyệt (lockfile ở gốc và sâu tới 3 cấp: `ios/Podfile.lock`, `app/pubspec.lock`) |
| G10 | manager giao việc thiếu `TASK/RUN/TEAM/INPUTS/LIMITS/ACCEPT`, brief > 40 dòng, giao cho agent ngoài đội, giao dev khi plan chưa duyệt (cả `team.mjs worker` cũng kiểm) |

Token duyệt chỉ do manager ghi **sau khi bạn đồng ý**, kèm nguyên văn lời bạn:
`team.mjs approve push|outward|deps|tools|delete --match "<lệnh>" --quote "<lời bạn>"`. Token dùng 1 lần, hết hạn sau 4 giờ.

## Luật & quyết định
- `knowledge/RULES.md`: luật chung `R-<NHÓM>-n`. Mỗi luật có Why (sự cố + lời gốc) và Source.
- `knowledge/DECISIONS.md`: quyết định chung `DEC-G-nnn`.
- `<repo>/.team/DECISIONS.md`, `.team/RULES.md`: riêng từng dự án (`DEC-P-nnn`). Nên commit 2 file này.
- Chỉ ghi qua CLI. CLI từ chối nguồn mơ hồ và secret:
  ```bash
  team.mjs decide --scope project --topic ux --decision "…" --why "…" --how "…" --source '"lời bạn"' --by user
  team.mjs lesson add --scope global --group SCOPE --roles dev --rule "…" --why "…" --source '"lời bạn" (ngày)'
  team.mjs decide … --roles manager,dev --covered-by R-SCOPE-1   # tuỳ chọn: ai cần đọc, luật nào đã nói điều này
  team.mjs decisions --grep logout      # tra trước khi hỏi
  team.mjs lint                         # kiểm format, id trùng, secret
  ```
- Khi bạn sửa lưng đội ("sai rồi", "đừng…"), manager đề xuất ghi 1 luật hoặc quyết định mới. Dự án nào, agent nào cũng học được.
- `team.mjs onboard --role <vai>` (việc đầu tiên của mỗi worker) không in gì hai lần: luật mà CONTRACT đã nêu
  (có ghi id) thì không lặp lại; quyết định chỉ in cho vai trong `**Roles:**`, và bỏ qua khi luật ghi ở
  `**Covered by:**` đã áp cho vai đó. Hai trường này tuỳ chọn; thiếu thì quyết định in cho mọi vai.

## Cấu hình dự án: `.team/config.json`
```json
{
  "approval": "plan",                 // plan (mặc định) | auto (dự án demo) | phase
  "stack": { "name": "flutter", "dir": "mobile", "fvm": true, "flavors": ["dev", "prod"] },   // do init ghi
  "commands": { "test": "npm test", "build": "npm run build", "lint": "npm run lint" },
  "protected_paths": [{ "glob": "src/**", "why": "synced from web repo", "fix_via": "scripts/apply-*.mjs codemod" }],
  "lanes": { "qa": ["**/*.test.*", "tests/**"], "designer": [] },
  "outward_commands": ["^make deploy"],
  "secret_globs": [],
  "graph": "auto",                     // bản đồ code graphify, chỉ JS/TS; false = tắt
  "report": { "category": "", "name": "" },   // nhãn Daily Report; "" = App / tên app trong file cấu hình, không có thì tên thư mục
  "workers": { "reviewer": "codex" },  // tuỳ chọn: vai → agent CLI chạy vai đó
  "git": {
    "worktree": true,                  // mỗi run một worktree + nhánh team/<run>; false = làm ở thư mục chính như cũ
    "base": "",                        // nhánh gốc + đích của PR; "" = nhánh thư mục chính đang đứng lúc start
    "remote": "origin",
    "auto_pr": true,                   // ship tự push nhánh của run và mở PR; false = cần approve push mỗi lần
    "copy": [".env"]                   // file bị git-ignore mà build cần, chép vào mỗi worktree mới
  }
}
```
`.team/runs/`, `.team/state/` và `.team/worktrees/` được thêm vào `.git/info/exclude` (chỉ local, không sửa `.gitignore`).
State theo máy (session manager, token, đường dẫn knowledge, danh sách project `projects.json` của Daily Report) nằm ở
`~/.ai-agents-team/`.

## Phát triển
```bash
npm test                 # 138 test: guard G1–G10 (cả các ca Flutter), hook ghi trạng thái worker, plan theo phần, usage, đồng bộ knowledge, nhận diện stack, team.mjs, đa host (hook Gemini, worker qua CLI giả lập, install), worktree + ship (conflict, qa kiểm lại, PR qua gh giả lập, nhiều run song song), graph JS/TS (graphify giả lập), Daily Report (project + repo git giả, ngày và múi giờ cố định, projects scan, title)
npm run lint             # team.mjs lint (ledgers, agents, hooks)
claude plugin validate plugins/team
```
Cấu trúc thư mục:
- `plugins/team/skills/lead/SKILL.md`: playbook của manager (mọi agent; trên agent khác in ra bằng `team.mjs playbook`).
- `plugins/team/skills/{design-direction,unslop,frontend-design}/`: 3 skill thiết kế đóng gói kèm plugin, chỉ Claude Code (`/team:<tên>`; nguồn và license ở mục "Thiết kế UI").
- `CONTRACT.md`: luật chung của worker.
- `agents/*.md`: 6 vai (định dạng subagent Claude; agent khác dùng phần thân làm prompt worker).
- `hooks/hooks.json`: hook cho Claude Code. Hook Gemini do `team.mjs install gemini` sinh ra.
- `scripts/team.mjs`: state, ledger, token, worker qua CLI, install, lint.
- `scripts/guard.mjs`: hook guard (`--host claude|gemini`).
- `scripts/lib/hosts.mjs`: mọi khác biệt giữa các agent (lệnh headless, định dạng hook, file cài đặt).
- `scripts/lib/stacks.mjs`: mọi khác biệt giữa các stack (nhận diện, config mặc định, hướng dẫn theo vai).
- `scripts/lib/graph.mjs`: bản đồ code cho JS/TS (gọi graphify đã cài trên máy).
- `scripts/lib/projects.mjs`: danh sách project dùng đội trên máy (`projects.json`, quét tìm `.team/`).
- `scripts/lib/report.mjs`: Daily Report (chọn ngày theo giờ máy, gom run + commit của bạn, tính Done/In Progress, nhãn App + tên app, in bản nháp).

## Giới hạn đã biết
- Adapter Gemini CLI và Codex viết theo tài liệu của hai CLI này và mới được kiểm bằng CLI giả lập trong test, chưa chạy
  trên máy có cài thật. Nếu flag hoặc định dạng hook của bản bạn dùng khác, sửa ở `lib/hosts.mjs`.
- Codex không có hook: G2–G10 không chặn được bằng máy. `workspace-write` cho phép ghi cả repo nên làn của qa/designer
  chỉ còn là luật.
- Guard đọc lệnh shell theo kiểu best-effort, nên lệnh cố tình lách (ví dụ script Python ghi file) có thể lọt. Lớp chính
  vẫn là allowlist `tools:` của từng vai cộng với CONTRACT.
- Manager bị khóa theo **session**: session được đánh dấu khi bạn gõ `/team:lead` hoặc manager chạy
  `team.mjs start|resume`, và được mở khóa bằng `team.mjs end`. Muốn làm việc bình thường trong cùng session thì
  `/team:lead end`.
- Worker chạy bằng CLI không tiếp tục được hội thoại cũ: trả lời câu hỏi của nó = chạy lại cùng brief kèm dòng `ANSWERS:`.
- Một phiên quản một run tại một thời điểm; song song thì mở thêm phiên. Lệnh `team.mjs` biết phiên nhờ biến
  `CLAUDE_CODE_SESSION_ID` của Claude Code. Trên Gemini CLI và Codex (chưa kiểm biến tương ứng), khi có nhiều run cùng
  chạy thì manager thêm `--run-id <id>` vào lệnh `team.mjs`; guard của Gemini vẫn nhận ra run qua output của `start`.
- `.team/` phải nằm ở gốc repo git thì mới có worktree.
- Worktree nằm trong `.team/worktrees/` của repo. Công cụ quét cả cây thư mục chính mà không theo `.gitignore` (vd
  `eslint .` của ESLint 9, jest) có thể thấy code trong đó: thêm `.team/` vào ignore của công cụ nếu gặp.
- Daily Report không fetch: nhánh "đã merge" hay chưa là theo ref local từ lần fetch cuối. Nhánh không qua run mà được
  merge bằng squash/rebase trên remote không bao giờ thành ancestor của base, nên vẫn In Progress cho tới khi bạn xoá nhánh.
  Vì vậy nhánh merge bằng squash/rebase (trên GitHub, hay `git merge --squash` ở local) ra 2 dòng cho một việc: dòng nhánh
  vẫn In Progress, và commit squash trên base (nếu mang email của bạn) thành một dòng Done riêng, cho tới khi bạn xoá nhánh ở local.
- Worktree dùng chung repo: commit trên nhánh mà không project đăng ký nào đang đứng (vd main ở một worktree chưa đăng
  ký, nhánh phụ, nhánh của app chưa `init`) không lên report ở đâu cả. Commit cũng có trên trunk (vd làm trên main rồi
  merge vào `apps/<tên>`) không hiện dưới dòng của app. Nhánh của một app merge vào nhánh của app khác trong cùng ngày
  thì commit vẫn ra ở cả hai dòng.
- Daily Report chỉ đếm commit có email trùng `user.email` của repo: commit làm bằng email khác (vd sửa trên web GitHub) bị sót.
- Run làm thẳng ở thư mục chính (không worktree) mà bạn cũng tự commit: report có thể ra hai dòng cho cùng một việc
  (dòng run và dòng nhánh), vì không có gì nối hai bên và manager không gộp dòng.
- Gemini, Codex, agent khác: sau khi cập nhật, chạy lại `install <host>` thì file đã cài mới biết lệnh `report`.
