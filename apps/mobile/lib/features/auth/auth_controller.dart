import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';
import '../../core/api_client.dart';
import '../../core/config.dart';
import '../../core/secure_store.dart';
import '../../core/ws_client.dart';

enum AuthStatus { loading, locked, unauthenticated, authenticated }

class AuthState {
  const AuthState({
    required this.status,
    this.session,
    this.biometricEnabled = false,
    this.error,
  });

  final AuthStatus status;
  final SessionTokens? session;
  final bool biometricEnabled;
  final String? error;
}

final secureStoreProvider = Provider<SecureSessionStore>((_) => SecureSessionStore());

final localeProvider = StateProvider<String>((_) => AppConfig.defaultLocale);

final apiClientProvider = Provider<ApiClient>((ref) {
  final store = ref.watch(secureStoreProvider);
  return ApiClient(
    store: store,
    onSessionExpired: () => ref.read(authControllerProvider.notifier).forceLogoutLocal(),
  );
});

final wsClientProvider = Provider<LiveWsClient>((ref) {
  final store = ref.watch(secureStoreProvider);
  final client = LiveWsClient(
    readAccessToken: () async => (await store.readSession())?.accessToken,
  );
  ref.onDispose(client.dispose);
  return client;
});

final authControllerProvider = NotifierProvider<AuthController, AuthState>(AuthController.new);

class AuthController extends Notifier<AuthState> {
  final _localAuth = LocalAuthentication();

  @override
  AuthState build() {
    Future.microtask(_restoreSession);
    return const AuthState(status: AuthStatus.loading);
  }

  Future<void> _restoreSession() async {
    final store = ref.read(secureStoreProvider);
    final savedLocale = await store.readLocale();
    if (savedLocale != null && (savedLocale == 'en' || savedLocale == 'bn')) {
      ref.read(localeProvider.notifier).state = savedLocale;
    }

    final session = await store.readSession();
    final biometricEnabled = await store.isBiometricEnabled();
    if (session == null) {
      state = AuthState(status: AuthStatus.unauthenticated, biometricEnabled: biometricEnabled);
      return;
    }
    if (biometricEnabled) {
      state = AuthState(
        status: AuthStatus.locked,
        session: session,
        biometricEnabled: true,
      );
      return;
    }
    state = AuthState(status: AuthStatus.authenticated, session: session, biometricEnabled: false);
    await ref.read(wsClientProvider).connect();
  }

  Future<bool> login(String email, String password) async {
    final api = ref.read(apiClientProvider);
    final store = ref.read(secureStoreProvider);
    try {
      final res = await api.dio.post<Map<String, dynamic>>(
        '/auth/login',
        data: {'email': email.trim(), 'password': password},
      );
      final body = res.data!;
      final user = body['user'] as Map<String, dynamic>;
      final session = SessionTokens(
        accessToken: body['accessToken'] as String,
        refreshToken: body['refreshToken'] as String,
        userId: user['id'] as String,
        tenantId: user['tenantId'] as String,
        role: user['role'] as String,
        name: user['name'] as String,
        email: user['email'] as String,
      );
      await store.saveSession(session);
      final bio = await store.isBiometricEnabled();
      state = AuthState(status: AuthStatus.authenticated, session: session, biometricEnabled: bio);
      await ref.read(wsClientProvider).connect();
      return true;
    } catch (err) {
      final apiErr = api.toApiException(err);
      state = AuthState(
        status: AuthStatus.unauthenticated,
        biometricEnabled: state.biometricEnabled,
        error: apiErr.message,
      );
      return false;
    }
  }

  Future<bool> unlockWithBiometrics(String reason) async {
    try {
      final canCheck = await _localAuth.canCheckBiometrics || await _localAuth.isDeviceSupported();
      if (!canCheck) {
        state = const AuthState(status: AuthStatus.unauthenticated, biometricEnabled: false);
        return false;
      }
      final ok = await _localAuth.authenticate(
        localizedReason: reason,
        options: const AuthenticationOptions(biometricOnly: true, stickyAuth: true),
      );
      if (ok && state.session != null) {
        state = AuthState(
          status: AuthStatus.authenticated,
          session: state.session,
          biometricEnabled: true,
        );
        await ref.read(wsClientProvider).connect();
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  Future<void> setBiometricEnabled(bool enabled) async {
    await ref.read(secureStoreProvider).setBiometricEnabled(enabled);
    state = AuthState(
      status: state.status,
      session: state.session,
      biometricEnabled: enabled,
    );
  }

  Future<void> logout() async {
    final store = ref.read(secureStoreProvider);
    final api = ref.read(apiClientProvider);
    final session = await store.readSession();
    try {
      await api.dio.post<void>(
        '/auth/logout',
        data: {'refreshToken': session?.refreshToken},
      );
    } catch (_) {
      // Clear local session regardless of network outcome.
    }
    await store.clearSession();
    state = AuthState(status: AuthStatus.unauthenticated, biometricEnabled: state.biometricEnabled);
  }

  Future<bool> deleteAccount(String password) async {
    final api = ref.read(apiClientProvider);
    final store = ref.read(secureStoreProvider);
    try {
      await api.dio.delete<void>('/account', data: {'password': password});
      await store.clearSession();
      state = const AuthState(status: AuthStatus.unauthenticated, biometricEnabled: false);
      return true;
    } catch (err) {
      final apiErr = api.toApiException(err);
      state = AuthState(
        status: state.status,
        session: state.session,
        biometricEnabled: state.biometricEnabled,
        error: apiErr.message,
      );
      return false;
    }
  }

  void forceLogoutLocal() {
    state = AuthState(status: AuthStatus.unauthenticated, biometricEnabled: state.biometricEnabled);
  }
}
