import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../features/auth/auth_controller.dart';
import '../features/auth/biometric_lock_screen.dart';
import '../features/auth/login_screen.dart';
import '../features/devices/claim_device_screen.dart';
import '../features/history/playback_screen.dart';
import '../features/history/trip_history_screen.dart';
import '../features/map/live_map_screen.dart';
import '../features/settings/settings_screen.dart';

final routerProvider = Provider<GoRouter>((ref) {
  final auth = ref.watch(authControllerProvider);

  return GoRouter(
    initialLocation: '/',
    redirect: (context, state) {
      final loc = state.matchedLocation;
      if (auth.status == AuthStatus.loading) return null;
      if (auth.status == AuthStatus.locked) {
        return loc == '/unlock' ? null : '/unlock';
      }
      if (auth.status == AuthStatus.unauthenticated) {
        return loc == '/login' ? null : '/login';
      }
      if (loc == '/login' || loc == '/unlock') {
        return '/';
      }
      return null;
    },
    routes: [
      GoRoute(path: '/login', builder: (_, __) => const LoginScreen()),
      GoRoute(path: '/unlock', builder: (_, __) => const BiometricLockScreen()),
      GoRoute(path: '/', builder: (_, __) => const LiveMapScreen()),
      GoRoute(path: '/devices/claim', builder: (_, __) => const ClaimDeviceScreen()),
      GoRoute(path: '/settings', builder: (_, __) => const SettingsScreen()),
      GoRoute(
        path: '/vehicles/:id/history',
        builder: (_, state) => TripHistoryScreen(vehicleId: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/vehicles/:id/playback',
        builder: (_, state) => PlaybackScreen(
          vehicleId: state.pathParameters['id']!,
          fromIso: state.uri.queryParameters['from'] ??
              DateTime.now().toUtc().subtract(const Duration(hours: 6)).toIso8601String(),
          toIso: state.uri.queryParameters['to'] ?? DateTime.now().toUtc().toIso8601String(),
        ),
      ),
    ],
    errorBuilder: (_, state) => Scaffold(body: Center(child: Text(state.error.toString()))),
  );
});
