Source: design-direction skill (the user's own, 2026-12-11), adapted to the team's lanes: no direct user questions, no screenshot or golden-test runs by the designer, output inside RUN.

# Flutter implementation

## Files

dev writes these after the user picks, with the values from DESIGN.md. If the app already has a theme file or a ThemeExtension, put the DESIGN.md values there instead of adding a second set (R-SCOPE-5).

```
lib/theme/
  app_tokens.dart          # ThemeExtension: radius, space, motion
  app_theme.dart           # buildTheme(): ThemeData from the chosen direction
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

Fonts: adding `google_fonts` to `pubspec.yaml` or bundling font files needs the user's yes first (G8), unless the project already has them. `google_fonts` is fine during development. For production and tests, bundle the font files in `assets/fonts/`, declare them in `pubspec.yaml`, and set `GoogleFonts.config.allowRuntimeFetching = false`.

Motion: read `context.tokens.motion`, and use `Duration.zero` when `MediaQuery.disableAnimationsOf(context)` is true.

## Previews

designer writes one self-contained HTML file per candidate at `RUN/design/directions/<slug>.html` (same rules as Previews in `web.md`), drawn in a 390×844 phone frame. It shows the shared sample content: app bar, list or cards, a small form, primary and secondary buttons, an empty state, and the diacritics test line when relevant (subset check and the "not render-checked" note: "Fonts and languages" in `directions.md`). It shows the candidate's colors, fonts, radius and spacing, not real Flutter widgets.

Golden tests only when the user asks, and they are qa's job (qa writes them and runs `flutter test --update-goldens`; the test environment draws text as boxes unless real fonts are loaded, for example with `FontLoader` from bundled assets).

## Checks after each screen

- `flutter analyze` and `flutter test`.
- Search for hard-coded styling outside `lib/theme/` (read-only):
  `grep -rnE "Colors\.|Color\(0x|fontSize: *[0-9]|circular\([0-9]|EdgeInsets\.all\([0-9]" lib --include=*.dart | grep -v "lib/theme/"`
