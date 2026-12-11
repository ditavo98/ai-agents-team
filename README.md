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
/team:lead resume                               # tiếp tục run dở
/team:lead end                                  # đóng run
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
5. **Dừng giữa chừng** chỉ khi gặp việc bắt buộc hỏi: push, deploy, xoá dữ liệu, cài lib, secret, đổi schema, 2 hướng ngang nhau.
6. **Báo cáo tiếng Việt:** file đã đổi (chưa commit), test pass/fail/chưa chạy, "Manager tự quyết", "Bạn đã chốt", commit message gợi ý.

**Không commit/push trừ khi bạn bảo.** Nói "dừng" thì manager dừng ngay (Claude: TaskStop; CLI worker: `team.mjs kill --all`).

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

Thêm stack mới: viết `detect…`, `…Defaults` và `…Guidance` trong `lib/stacks.mjs`, không đụng phần lõi.

## Lint rules chạy bằng máy (`plugins/team/scripts/guard.mjs`)
Chỉ có tác dụng trong session manager và với các worker, **riêng G1 áp cho mọi session**. Chạy trên Claude Code và
Gemini CLI; Codex không có hook nên các mục dưới chỉ là luật (cộng sandbox của Codex).

| Mã | Chặn |
|---|---|
| G1 | commit có `Co-Authored-By` / "Generated with Claude/Gemini/Codex…" (mọi session) |
| G2 | worker ghi git; mọi vai: `push --force`, `--no-verify`, `reset --hard`, `clean -f`, `add -A/.`, `commit -a`, `stash`, `checkout .` |
| G3 | đọc `.env*` (trừ `.env.example`), keystore, `.p12/.pem/.p8`, `key.properties`/`keystore.properties` (mật khẩu ký Android), credentials, `secret_globs` của dự án |
| G4 | sửa tay `protected_paths` của dự án; thông báo chặn chỉ ra cách sửa đúng (`fix_via`) |
| G5 | ghi ngoài làn của vai; reviewer, security, designer chạy lệnh sinh hoặc ghi file project (codegen, gen-l10n, build, cài đặt, test, script của project; DEC-G-037); manager đọc/sửa code hoặc chạy build |
| G6 | `sudo`, `curl … \| sh`, cài global (cả `flutter upgrade/channel <x>/config --…`, `dart pub global activate`, `fvm install/use`, `sdkmanager`), `ln -s node_modules`, `adb monkey`, `rm -rf` thư mục không phải build/tmp |
| G7 | push, deploy, publish, `gh pr/workflow/secret`, `adb uninstall`, `flutter install` (gỡ app cũ trước), `shorebird release/patch`, `firebase appdistribution:…`, `flutterfire configure`…: cần token duyệt 1 lần |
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
  "workers": { "reviewer": "codex" }   // tuỳ chọn: vai → agent CLI chạy vai đó
}
```
`.team/runs/` và `.team/state/` được thêm vào `.git/info/exclude` (chỉ local, không sửa `.gitignore`).
State theo máy (session manager, token, đường dẫn knowledge) nằm ở `~/.ai-agents-team/`.

## Phát triển
```bash
npm test                 # 67 test: guard G1–G10 (cả các ca Flutter), hook ghi trạng thái worker, plan theo phần, usage, đồng bộ knowledge, nhận diện stack, team.mjs, đa host (hook Gemini, worker qua CLI giả lập, install)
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
