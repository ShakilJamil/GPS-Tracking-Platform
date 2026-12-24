import 'package:flutter/material.dart';

/// Original palette — no copied ADL or Tracksolid branding.
class AppColors {
  static const brand = Color(0xFF0F766E); // Deep teal
  static const brandDark = Color(0xFF115E59);
  static const surface = Color(0xFFF8FAFC);
  static const moving = Color(0xFF16A34A); // Emerald
  static const idle = Color(0xFFD97706); // Amber
  static const stopped = Color(0xFF2563EB); // Slate blue
  static const offline = Color(0xFF64748B); // Cool gray
  static const danger = Color(0xFFDC2626); // Crimson

  static Color forStatus(String status) {
    switch (status) {
      case 'moving':
        return moving;
      case 'idle':
        return idle;
      case 'stopped':
        return stopped;
      default:
        return offline;
    }
  }
}

ThemeData buildAppTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: AppColors.brand,
    brightness: Brightness.light,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: AppColors.surface,
    appBarTheme: const AppBarTheme(centerTitle: false, elevation: 0),
    inputDecorationTheme: const InputDecorationTheme(
      border: OutlineInputBorder(),
    ),
  );
}
