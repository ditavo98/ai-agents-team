# Chọn design skill cho AI agent: Web JS và Flutter

Dec 11, 2026 · @Tai

## Tóm tắt khuyến nghị

Không skill nào tự làm ra giao diện vừa đẹp vừa khác nhau ở mọi dự án. Cách ổn định nhất là ghép ba thứ: một skill nền, một file mô tả hướng thiết kế riêng cho từng dự án, và một vòng kiểm tra bằng ảnh chụp màn hình.

| Nền tảng | Skill chính | Bổ sung | Lý do |
| --- | --- | --- | --- |
| Web JS (React, Vue, Svelte, Next, Astro) | Impeccable | taste-skill cho landing page; Playwright để chụp màn hình | Có lệnh chỉnh hướng (bolder, quieter, distill), tạo PRODUCT.md và DESIGN.md, có bộ dò 62 lỗi kiểu "AI slop" |
| Flutter | Plugin chính thức Dart and Flutter | Impeccable đặt Platform là adaptive; golden test | Plugin chính thức lo phần kỹ thuật, phần thẩm mỹ phải nhờ skill khác |
| Cả hai | Skill design-direction (viết sẵn ở mục cuối) | DESIGN.md | Bắt agent chốt một hướng thiết kế riêng trước khi viết UI |

Bốn nguyên tắc để giao diện không lặp lại:

1. Mỗi dự án chốt một hướng thiết kế có tên, ghi vào DESIGN.md trước khi agent viết dòng UI đầu tiên.
2. Tách token (màu, font, bo góc, khoảng cách, chuyển động) khỏi component. Đổi hướng thiết kế chỉ cần đổi token, không sửa từng màn hình.
3. Bắt agent đưa ra 2 đến 3 phương án khác nhau rõ rệt, người chọn rồi mới làm tiếp.
4. Ghi rõ những thứ dự án này không được giống (anti-reference).

## Vì sao giao diện do AI làm hay giống nhau

Model luôn chọn phương án phổ biến nhất trong dữ liệu huấn luyện. Không có hướng dẫn, web ra cùng một khuôn: font Inter, gradient tím sang xanh, card lồng card ([Impeccable](https://github.com/pbakaus/impeccable)). Adrian Krebs kiểm tra 500 trang Show HN và thấy 67% mang dấu hiệu thiết kế bởi AI ([tóm tắt](https://aiproductivity.ai/news/ai-design-slop-show-hn-analysis/)).

Flutter cũng vậy: Card, ListTile, AppBar mặc định, màu Material gốc và khoảng cách gõ cứng ([Patrick Botkins](https://dev.to/patrick_botkins_9aac0a7c5/why-ai-coding-tools-generate-ugly-flutter-apps-and-how-to-fix-it-3a9c)).

Cài design skill thường chỉ đẩy model sang một mặc định khác. Paul Bakaus, tác giả Impeccable, cảnh báo rằng nếu ai cũng dùng chung một skill thì mọi thứ lại hội tụ về một kiểu ([Latent Space](https://www.latent.space/p/skill-engineering-design)).

Ba nguyên nhân gốc cần xử lý:

- **Thiếu brief riêng:** agent không biết người dùng là ai, ngành gì, cần cảm giác gì.
- **Thiếu token:** mỗi màn hình tự chọn màu và khoảng cách, nên vừa rời rạc vừa giống mặc định.
- **Không nhìn kết quả:** agent không chụp màn hình để so sánh, nên không tự phát hiện chỗ xấu.

## Design skill cho Web JS

Impeccable là lựa chọn chính cho giao diện sản phẩm. Với landing page, taste-skill hoặc Hallmark tạo được nhiều khác biệt hơn nhờ cơ chế "chia bài" theme và bố cục. Mỗi loại việc chỉ nên bật một skill chính để hướng dẫn không chồng chéo.

| Skill | Cách tạo khác biệt giữa các dự án | Hợp nhất với | Điểm yếu | Lệnh cài |
| --- | --- | --- | --- | --- |
| [Impeccable](https://github.com/pbakaus/impeccable) | PRODUCT.md, DESIGN.md riêng từng dự án; lệnh bolder, quieter, distill; `generate` ra nhiều biến thể; `live` để chọn biến thể ngay trên trình duyệt | Giao diện sản phẩm và trang marketing, dự án dài hơi | Bộ dò lỗi và live mode chỉ chạy trên web | `npx impeccable install` rồi `/impeccable init` |
| [taste-skill](https://github.com/leonxlnx/taste-skill) | Phân loại doanh nghiệp, rồi chia bảng màu và cặp font theo ngành, chọn 1 trong 11 bố cục hero | Landing page, site marketing | Tốn token và chậm hơn các skill khác | `npx skills add https://github.com/Leonxlnx/taste-skill --skill "design-taste-frontend"` |
| [Hallmark](https://github.com/nutlope/hallmark) | Kho 50 theme "chất liệu"; mỗi lần build đề xuất 3 theme hợp prompt; cùng theme vẫn ra trang khác nhau | Landing page HTML và CSS | Đầu ra là HTML, CSS tự chứa; cần Chrome để kiểm tra | `npx skills add nutlope/hallmark` |
| [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Chọn style theo loại sản phẩm và ngành; ghi MASTER.md kèm file riêng cho từng trang; xuất token CSS | Dựng design system nhanh cho nhiều stack | Là kho tra cứu, không tự sửa app | `npx ui-ux-pro-max-cli init --ai claude` |
| [frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) (Anthropic) | Chỉ nhắc model chọn một hướng táo bạo, không có script | Mốc cơ bản, nhanh, ít token | Dễ ra kết quả chung chung | `npx skills add anthropics/skills --skill frontend-design` |

Một bài chấm điểm cùng một brief cho Hallmark 95, Impeccable 92, frontend-design 64 ([The Tool Nerd](https://www.thetoolnerd.com/p/best-claude-skills-ui-ux-design)). Khi so trực tiếp, taste-skill bắt được nhiều lỗi bố cục hơn, còn Impeccable bắt nhiều lỗi tương phản màu hơn ([DevToolLab](https://devtoollab.com/blog/ai-taste-skills)).

## Design skill cho Flutter

Flutter cần hai lớp skill. Skill chính thức lo việc code đúng, còn một design skill khác lo phần thẩm mỹ. Để đổi phong cách được, mọi giá trị hình ảnh phải đi qua ThemeData và ThemeExtension.

| Lớp | Công cụ | Vai trò | Cài đặt |
| --- | --- | --- | --- |
| Kỹ thuật | [Plugin Dart and Flutter chính thức](https://docs.flutter.dev/ai/agent-skills) | Layout responsive, routing, JSON, widget preview, widget test | Claude Code: `claude plugin install dart-and-flutter@anthropic-plugin-directory`. Agent khác: `npx skills add flutter/agent-plugins --skill '*' --agent universal --yes` |
| Thẩm mỹ | [Impeccable](https://github.com/pbakaus/impeccable) | Chọn hướng, lệnh chỉnh, `audit` đọc thẳng mã Flutter | `npx impeccable install`, rồi ghi `## Platform` là `adaptive` trong PRODUCT.md |
| Thẩm mỹ (thay thế) | [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Có sẵn stack Flutter; sinh MASTER.md rồi ánh xạ sang ThemeData | `npx ui-ux-pro-max-cli init --ai claude` |
| Thẩm mỹ (cộng đồng) | [flutter-skills của thienqo](https://tessl.io/registry/thiennc-tesoglobal/flutter-skills/0.14.0/files), [material-3-skill](https://github.com/hamen/material-3-skill) | flutter-ui-design, flutter-figma-workflow, flutter-animation; kiểm tra chuẩn Material 3 | Theo README từng repo |
| Kiểm tra | Golden test, Widgetbook | Chụp widget và so với thiết kế; chặn lỗi giao diện trong CI | Có sẵn trong `flutter_test` |

Lưu ý: bộ dò lỗi và live mode của Impeccable chỉ chạy trên web. Với Flutter, golden test thay cho vòng kiểm tra bằng ảnh.

**Quy tắc số một:** không để agent gõ cứng `Colors.blue` hay `TextStyle(fontSize: 14)` trong widget. Màu lấy từ ColorScheme, chữ lấy từ TextTheme. Bo góc, khoảng cách và chuyển động đặt trong một ThemeExtension. Khi đó, đổi hướng thiết kế chỉ cần đổi một file theme.

```dart
import 'dart:ui' show lerpDouble;
import 'package:flutter/material.dart';

@immutable
class AppTokens extends ThemeExtension<AppTokens> {
  const AppTokens({required this.radius, required this.space, required this.motion});

  final double radius;   // bo góc chung
  final double space;    // đơn vị khoảng cách gốc
  final Duration motion; // thời lượng chuyển động chuẩn

  @override
  AppTokens copyWith({double? radius, double? space, Duration? motion}) => AppTokens(
        radius: radius ?? this.radius,
        space: space ?? this.space,
        motion: motion ?? this.motion,
      );

  @override
  AppTokens lerp(AppTokens? other, double t) {
    if (other == null) return this;
    return AppTokens(
      radius: lerpDouble(radius, other.radius, t)!,
      space: lerpDouble(space, other.space, t)!,
      motion: t < 0.5 ? motion : other.motion,
    );
  }
}

// Trong widget:
// final tokens = Theme.of(context).extension<AppTokens>()!;
// Padding(padding: EdgeInsets.all(tokens.space * 2), ...)
```

Very Good Ventures dùng một skill chuyển Figma sang Flutter và cho rằng bước ánh xạ token vào ColorScheme, TextTheme, ThemeExtension là bước có tác dụng lớn nhất. Họ cũng thấy AI so ảnh vẫn bỏ sót viền 1px hay bóng đổ lệch nhẹ, nên cần thêm golden test ([VGV](https://verygood.ventures/blog/figma-to-flutter-claude-code-skill-golden-tests/)).

## Cách làm giao diện linh hoạt, không lặp lại

Sự khác biệt đến từ quyết định ở đầu vào, không đến từ việc đổi skill. Quyết định càng nằm ở lớp trên (brief, hướng thiết kế) thì càng kéo theo nhiều thay đổi ở lớp dưới mà không phải sửa từng màn hình.

&#91;embedded content: Năm lớp của giao diện · người chốt 2 lớp trên, agent làm 3 lớp dưới\]

Đổi phong cách chỉ cần đổi hai lớp trên và file token; component và màn hình tự đổi theo.

Bảy cách làm cụ thể:

1. **Brief cụ thể.** Ghi người dùng chính, ngành, ba tính từ cho cảm giác mong muốn, một hai sản phẩm thật để tham khảo. "App quản lý chi tiêu" ra kết quả chung chung; "app chi tiêu cho sinh viên, cảm giác nhẹ, vui, tiết kiệm, tham khảo vé tàu Nhật" ra kết quả riêng.
2. **Chọn từ một thư viện hướng thiết kế có tên.** Ví dụ Editorial, Swiss grid, Soft organic, Technical dense, Brutalist, Playful, Quiet luxury, Retro print. Mỗi hướng quy định họ font, cách phối màu, hình khối, mật độ và chuyển động. Skill design-direction ở mục cuối có sẵn 10 hướng.
3. **Dùng núm chỉnh thay cho tính từ.** Thang 1 đến 10 cho VARIANCE (đối xứng đến phá cách), DENSITY (thoáng đến dày), MOTION (tĩnh đến nhiều chuyển động), CONTRAST (dịu đến gắt). Cùng một hướng, đổi núm là ra biến thể mới.
4. **Tách token khỏi component.** Web dùng CSS variables hoặc theme của Tailwind; Flutter dùng ThemeData và ThemeExtension. Đổi hướng thiết kế chỉ là thay file token.
5. **Luôn có 2 đến 3 phương án.** Agent dựng cho mỗi hướng một màn hình mẫu, người chọn. Impeccable có `generate` và `live`; Hallmark tự đề xuất 3 theme cho mỗi lần build.
6. **Khóa lại sau khi chọn.** Ghi hướng đã chọn vào DESIGN.md. Trong một dự án, mọi màn hình nhất quán; giữa các dự án thì khác nhau.
7. **Ghi lịch sử để không lặp giữa các dự án.** Một file liệt kê hướng và font đã dùng; agent không chọn lại hướng của 3 dự án gần nhất. Skill design-direction làm việc này tự động.

Muốn đổi phong cách cho một dự án đang chạy: tạo nhánh mới, chạy lại bước chọn hướng, để agent chỉ sửa DESIGN.md và file token, rồi chụp lại mọi màn hình để so.

## Quy trình làm việc với agent

Tám bước dưới đây dùng chung cho web và Flutter; chỗ nào khác nhau có ghi rõ. Bước 3 và 4 quyết định dự án có diện mạo riêng hay không.

1. **Cài skill.** Web: Impeccable và design-direction. Flutter: plugin Dart and Flutter, Impeccable và design-direction.
2. **Viết brief.** Chạy `/impeccable init` để agent hỏi và ghi PRODUCT.md. Với Flutter, đặt mục `## Platform` là `adaptive`.
3. **Chọn hướng.** Chạy `/design-direction`. Agent đọc PRODUCT.md và file lịch sử, đề xuất 3 hướng khác nhau rõ rệt, dựng cho mỗi hướng một màn hình mẫu. Bạn chọn một, hoặc yêu cầu trộn.
4. **Khóa token.** Agent ghi DESIGN.md và file token: web là `src/styles/tokens.css` hoặc theme của Tailwind; Flutter là `lib/theme/app_theme.dart`.
5. **Dựng màn hình.** Yêu cầu như bình thường. Agent chỉ được dùng token, không gõ cứng giá trị.
6. **Kiểm tra bằng ảnh.** Web: chụp bằng Playwright ở 375, 768, 1280 px và chạy `npx impeccable detect src/`. Flutter: `flutter test --update-goldens` lần đầu, sau đó `flutter test` và `flutter analyze`. Có lỗi thì quay lại bước 5.
7. **Tinh chỉnh.** Dùng `/impeccable bolder`, `quieter`, `distill`, `polish`. Với Flutter, dùng thêm `/impeccable audit`.
8. **Đổi phong cách khi cần.** Tạo nhánh mới và chạy `/design-direction change`. Chỉ DESIGN.md và file token thay đổi.

## Mẫu DESIGN.md

Mỗi dự án có một file DESIGN.md ở thư mục gốc; agent đọc nó trước mọi việc liên quan đến UI. Mẫu dưới đây đã điền sẵn cho một app chi tiêu dành cho sinh viên; skill design-direction ghi đúng định dạng này.

```markdown
# DESIGN.md

## Direction
- Name: Soft organic
- Summary: Calm, warm, rounded. Feels like a paper notebook, not a bank.
- Dials: VARIANCE 4 / DENSITY 3 / MOTION 5 / CONTRAST 4
- Chosen: 2026-12-11. Rejected: Swiss grid, Playful.

## Brief
- Users: university students tracking small daily spending
- Feeling: light, friendly, thrifty
- References: Japanese rail tickets, Muji stationery
- Anti-references: generic fintech dashboards, purple gradients, glassmorphism

## Tokens
| Role    | Light   | Dark    |
|---------|---------|---------|
| bg      | #F6F1E9 | #1C1A17 |
| surface | #FFFDF8 | #26231F |
| text    | #2B2620 | #EFE8DC |
| muted   | #7A6F62 | #A89C8C |
| accent  | #D9683A | #F08A5D |
| danger  | #B3261E | #F2B8B5 |

- Type: Display "Fraunces" 600; Body "Nunito Sans" 400/600
- Scale (px): 12 / 14 / 16 / 20 / 28 / 40
- Radius: card 16, input 12, chip 999
- Space unit: 4 (steps 4 8 12 16 24 32 48)
- Elevation: none. Separate surfaces by tone, not shadow.
- Motion: standard 220ms ease-out; respect reduced motion

## Components
- Primary button: filled accent, radius 12, height 48
- Cards: surface tone, 1px border in muted at 20% opacity
- Lists: dividers, not nested cards

## Platform mapping
- Web: CSS variables in src/styles/tokens.css (--ds-bg, --ds-radius-card, --ds-space-4)
- Flutter: ColorScheme + TextTheme + AppTokens (ThemeExtension) in lib/theme/app_theme.dart

## Rules
- Never hard-code colors, font sizes, radii or spacing in components.
- One accent per screen. No gradients.
```

## Skill design-direction

Skill design-direction bắt agent chọn một hướng thiết kế riêng, dựng 3 bản xem trước, rồi khóa hướng đã chọn vào DESIGN.md và token. Nó cũng ghi lại lịch sử để dự án sau không lặp lại. Skill chạy được cho cả web và Flutter, dùng kèm Impeccable chứ không thay thế.

| File | Nội dung |
| --- | --- |
| `SKILL.md` | Quy trình 5 bước, 3 chế độ, 4 núm chỉnh, định dạng DESIGN.md, kiểm tra font hiển thị đúng dấu tiếng Việt |
| `references/directions.md` | 10 hướng: Editorial, Swiss grid, Soft organic, Technical dense, Brutalist, Playful, Quiet luxury, Retro print, Calm utility, Cinematic dark. Mỗi hướng có font, màu, hình khối, chuyển động và núm mặc định |
| `references/web.md` | Bản xem trước HTML, script chụp bằng Playwright, token CSS tiền tố `--ds-`, ánh xạ sang Tailwind v3 và v4 |
| `references/flutter.md` | AppTokens, hàm dựng ThemeData với màu cụ thể, golden test cho bản xem trước, lệnh tìm giá trị gõ cứng |
| `history.md` | Bảng các hướng đã dùng ở những dự án trước |

Cài đặt: file `design-direction.skill` là một file zip (đổi đuôi thành `.zip` nếu máy không tự mở).

- **Claude Code, dùng cho mọi dự án:** giải nén vào `~/.claude/skills/`, để có `~/.claude/skills/design-direction/SKILL.md`. Cách này được khuyên dùng vì file lịch sử nằm chung một chỗ cho mọi dự án.
- **Chỉ một dự án:** giải nén vào `.claude/skills/` trong repo. Lịch sử khi đó chỉ tính trong dự án này.
- **Codex, Cursor, Antigravity và các agent theo chuẩn Agent Skills:** chép thư mục vào thư mục skills của agent đó, ví dụ `~/.agents/skills/` hoặc `.agents/skills/`.

Cách gọi:

- `/design-direction`: dự án mới, chưa có DESIGN.md.
- `/design-direction change`: đổi phong cách cho dự án đang có; chỉ DESIGN.md và file token thay đổi.
- `/design-direction remix`: giữ hướng hiện tại, thử bộ núm chỉnh mới.

Trên Codex, gọi bằng `$design-direction` thay cho dấu gạch chéo.

## Nguồn tham khảo

- [Impeccable — README trên GitHub](https://github.com/pbakaus/impeccable)
- [taste-skill — README trên GitHub](https://github.com/leonxlnx/taste-skill)
- [Hallmark — README trên GitHub](https://github.com/nutlope/hallmark)
- [UI/UX Pro Max — README trên GitHub](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill)
- [frontend-design — Anthropic skills](https://github.com/anthropics/skills/tree/main/skills/frontend-design)
- [Agent skills cho Flutter và Dart — tài liệu Flutter](https://docs.flutter.dev/ai/agent-skills)
- [Very Good Ventures — skill Figma sang Flutter với golden test](https://verygood.ventures/blog/figma-to-flutter-claude-code-skill-golden-tests/)
- [Patrick Botkins — vì sao AI làm app Flutter xấu](https://dev.to/patrick_botkins_9aac0a7c5/why-ai-coding-tools-generate-ugly-flutter-apps-and-how-to-fix-it-3a9c)
- [Latent Space — phỏng vấn Paul Bakaus](https://www.latent.space/p/skill-engineering-design)
- [The Tool Nerd — so sánh design skill](https://www.thetoolnerd.com/p/best-claude-skills-ui-ux-design)
- [DevToolLab — Taste Skill và Impeccable](https://devtoollab.com/blog/ai-taste-skills)
- [Phân tích 500 trang Show HN của Adrian Krebs](https://aiproductivity.ai/news/ai-design-slop-show-hn-analysis/)
