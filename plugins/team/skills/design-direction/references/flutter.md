# Flutter implementation

## Files

```
lib/theme/
  app_tokens.dart          # ThemeExtension: radius, space, motion
  app_theme.dart           # buildTheme(): ThemeData from the chosen direction
  directions/<slug>.dart   # only during preview; one per candidate
lib/design_preview/design_preview_screen.dart   # only during preview
test/design_preview/design_preview_test.dart    # golden tests for previews
```

## Tokens

```dart
// lib/theme/app_tokens.dart
import 'dart:ui' show lerpDouble;
import 'package:flutter/material.dart';

@immutable
class AppTokens extends ThemeExtension<AppTokens> {
  const AppTokens({
    required this.radiusCard,
    required this.radiusInput,
    required this.space,
    required this.motion,
  });

  final double radiusCard;
  final double radiusInput;
  final double space; // base unit, usually 4
  final Duration motion;

  @override
  AppTokens copyWith({double? radiusCard, double? radiusInput, double? space, Duration? motion}) =>
      AppTokens(
        radiusCard: radiusCard ?? this.radiusCard,
        radiusInput: radiusInput ?? this.radiusInput,
        space: space ?? this.space,
        motion: motion ?? this.motion,
      );

  @override
  AppTokens lerp(AppTokens? other, double t) {
    if (other == null) return this;
    return AppTokens(
      radiusCard: lerpDouble(radiusCard, other.radiusCard, t)!,
      radiusInput: lerpDouble(radiusInput, other.radiusInput, t)!,
      space: lerpDouble(space, other.space, t)!,
      motion: t < 0.5 ? motion : other.motion,
    );
  }
}

extension AppTokensX on BuildContext {
  AppTokens get tokens => Theme.of(this).extension<AppTokens>()!;
}
```

## Theme

Build ColorScheme explicitly from the DESIGN.md roles when the direction defines exact colors. `ColorScheme.fromSeed` is acceptable only for Calm utility, because it pulls everything toward the default Material look.

```dart
// lib/theme/app_theme.dart
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'app_tokens.dart';

ThemeData buildTheme({required Brightness brightness}) {
  final light = brightness == Brightness.light;
  final scheme = ColorScheme(
    brightness: brightness,
    primary: light ? const Color(0xFFD9683A) : const Color(0xFFF08A5D), // accent
    onPrimary: Colors.white,
    secondary: light ? const Color(0xFF7A6F62) : const Color(0xFFA89C8C), // muted
    onSecondary: Colors.white,
    error: light ? const Color(0xFFB3261E) : const Color(0xFFF2B8B5),
    onError: Colors.white,
    surface: light ? const Color(0xFFFFFDF8) : const Color(0xFF26231F),
    onSurface: light ? const Color(0xFF2B2620) : const Color(0xFFEFE8DC),
  );
  const tokens = AppTokens(radiusCard: 16, radiusInput: 12, space: 4, motion: Duration(milliseconds: 220));

  final body = GoogleFonts.nunitoSansTextTheme();
  final textTheme = body.copyWith(
    displayLarge: GoogleFonts.fraunces(textStyle: body.displayLarge, fontWeight: FontWeight.w600),
    headlineMedium: GoogleFonts.fraunces(textStyle: body.headlineMedium, fontWeight: FontWeight.w600),
  ).apply(bodyColor: scheme.onSurface, displayColor: scheme.onSurface);

  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: light ? const Color(0xFFF6F1E9) : const Color(0xFF1C1A17), // bg
    textTheme: textTheme,
    extensions: const [tokens],
    cardTheme: CardThemeData(
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(tokens.radiusCard)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(tokens.radiusInput)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(48),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(tokens.radiusInput)),
      ),
    ),
  );
}
```

Hex values live only in theme files. Replace the example values with the ones in DESIGN.md. Older Flutter versions use `CardTheme` instead of `CardThemeData`; match the project's SDK.

Fonts: `google_fonts` is fine during development. For production and tests, bundle the font files in `assets/fonts/`, declare them in `pubspec.yaml`, and set `GoogleFonts.config.allowRuntimeFetching = false`.

Motion: read `context.tokens.motion`, and use `Duration.zero` when `MediaQuery.disableAnimationsOf(context)` is true.

## Previews

1. One file per candidate in `lib/theme/directions/<slug>.dart`, each exposing `ThemeData <slug>Theme()`.
2. `DesignPreviewScreen` shows the shared sample content: app bar, list or cards, a small form, primary and secondary buttons, an empty state, and the diacritics test line when relevant.
3. Golden tests render the same screen under each theme:

```dart
// test/design_preview/design_preview_test.dart
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
// import the preview screen and the candidate themes

void main() {
  final themes = <String, ThemeData Function()>{
    // 'soft_organic': softOrganicTheme,
    // 'swiss_grid': swissGridTheme,
    // 'retro_print': retroPrintTheme,
  };

  for (final entry in themes.entries) {
    testWidgets('design preview ${entry.key}', (tester) async {
      await tester.binding.setSurfaceSize(const Size(390, 844));
      await tester.pumpWidget(MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: entry.value(),
        home: const DesignPreviewScreen(),
      ));
      await tester.pumpAndSettle();
      await expectLater(
        find.byType(DesignPreviewScreen),
        matchesGoldenFile('goldens/${entry.key}.png'),
      );
    });
  }
}
```

Run `flutter test --update-goldens test/design_preview` to create the images, then show them to the user. Note: by default the test environment draws text as boxes unless real fonts are loaded (for example with `FontLoader` from bundled assets). Goldens still show layout, color, radius and spacing; say so if fonts are not loaded.

## Checks after each screen

- `flutter analyze` and `flutter test`.
- Search for hard-coded styling outside `lib/theme/`:
  `grep -rnE "Colors\.|Color\(0x|fontSize: *[0-9]|circular\([0-9]|EdgeInsets\.all\([0-9]" lib --include=*.dart | grep -v "lib/theme/"`
- If Impeccable is installed, `/impeccable audit` reads Flutter source directly.
