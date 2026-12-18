import 'package:flutter/material.dart';

class KakshaColors {
  // Modern Slate + Electric Indigo + Emerald semantic palette
  static const Color ink = Color(0xFF0F172A);
  static const Color ink2 = Color(0xFF1E293B);
  static const Color muted = Color(0xFF64748B);
  static const Color blue = Color(0xFF2563EB);
  static const Color blueDark = Color(0xFF1D4ED8);
  static const Color indigo = Color(0xFF4F46E5);
  static const Color page = Color(0xFFF4F7FB);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color surfaceSoft = Color(0xFFF8FAFC);
  static const Color rule = Color(0xFFE2E8F0);
  static const Color ruleSoft = Color(0xFFF1F5F9);
  static const Color mark = Color(0xFFFEF08A);

  static const Color ok = Color(0xFF0F766E);
  static const Color okBg = Color(0xFFCCFBF1);
  static const Color bad = Color(0xFFB91C1C);
  static const Color badBg = Color(0xFFFEE2E2);
  static const Color warn = Color(0xFFB45309);
  static const Color warnBg = Color(0xFFFEF3C7);
  static const Color info = Color(0xFF1D4ED8);
  static const Color infoBg = Color(0xFFDBEAFE);
  static const Color quietBg = Color(0xFFF1F5F9);
  static const Color quietFg = Color(0xFF475569);
  static const Color demoBg = Color(0xFFFFF8DC);
  static const Color demoBorder = Color(0xFFECDCA0);
  static const Color demoFg = Color(0xFF5C4700);

  static const LinearGradient heroGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF0F172A), Color(0xFF1E3A8A), Color(0xFF312E81)],
  );

  static const LinearGradient accentGradient = LinearGradient(
    begin: Alignment.centerLeft,
    end: Alignment.centerRight,
    colors: [Color(0xFF2563EB), Color(0xFF4F46E5)],
  );
}

ThemeData buildKakshaTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: KakshaColors.blue,
    primary: KakshaColors.blue,
    secondary: KakshaColors.indigo,
    onPrimary: Colors.white,
    surface: KakshaColors.surface,
    onSurface: KakshaColors.ink,
    error: KakshaColors.bad,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: KakshaColors.page,
    dividerColor: KakshaColors.rule,
    cardTheme: CardThemeData(
      color: KakshaColors.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: const BorderSide(color: KakshaColors.rule),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: KakshaColors.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: KakshaColors.surfaceSoft,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: KakshaColors.rule),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: KakshaColors.rule),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: KakshaColors.blue, width: 1.8),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: KakshaColors.bad),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: KakshaColors.blue,
        foregroundColor: Colors.white,
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: KakshaColors.ink2,
        backgroundColor: KakshaColors.surface,
        side: const BorderSide(color: KakshaColors.rule),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
      ),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: KakshaColors.surfaceSoft,
      selectedColor: KakshaColors.infoBg,
      side: const BorderSide(color: KakshaColors.rule),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
      labelStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: KakshaColors.ink2),
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: KakshaColors.ink,
      foregroundColor: Colors.white,
      elevation: 0,
    ),
  );
}
