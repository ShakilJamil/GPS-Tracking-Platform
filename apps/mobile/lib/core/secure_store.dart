import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class SessionTokens {
  const SessionTokens({
    required this.accessToken,
    required this.refreshToken,
    required this.userId,
    required this.tenantId,
    required this.role,
    required this.name,
    required this.email,
  });

  final String accessToken;
  final String refreshToken;
  final String userId;
  final String tenantId;
  final String role;
  final String name;
  final String email;
}

/// Wrapper over platform keychain / Android Keystore (`flutter_secure_storage`).
class SecureSessionStore {
  SecureSessionStore([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  static const _kAccess = 'access_token';
  static const _kRefresh = 'refresh_token';
  static const _kUserId = 'user_id';
  static const _kTenantId = 'tenant_id';
  static const _kRole = 'user_role';
  static const _kName = 'user_name';
  static const _kEmail = 'user_email';
  static const _kBiometricEnabled = 'biometric_enabled';
  static const _kLocale = 'app_locale';

  Future<void> saveSession(SessionTokens tokens) async {
    await Future.wait([
      _storage.write(key: _kAccess, value: tokens.accessToken),
      _storage.write(key: _kRefresh, value: tokens.refreshToken),
      _storage.write(key: _kUserId, value: tokens.userId),
      _storage.write(key: _kTenantId, value: tokens.tenantId),
      _storage.write(key: _kRole, value: tokens.role),
      _storage.write(key: _kName, value: tokens.name),
      _storage.write(key: _kEmail, value: tokens.email),
    ]);
  }

  Future<SessionTokens?> readSession() async {
    final access = await _storage.read(key: _kAccess);
    final refresh = await _storage.read(key: _kRefresh);
    final userId = await _storage.read(key: _kUserId);
    final tenantId = await _storage.read(key: _kTenantId);
    final role = await _storage.read(key: _kRole);
    final name = await _storage.read(key: _kName);
    final email = await _storage.read(key: _kEmail);
    if (access == null || refresh == null || userId == null || tenantId == null || role == null || email == null) {
      return null;
    }
    return SessionTokens(
      accessToken: access,
      refreshToken: refresh,
      userId: userId,
      tenantId: tenantId,
      role: role,
      name: name ?? email,
      email: email,
    );
  }

  Future<void> clearSession() async {
    await Future.wait([
      _storage.delete(key: _kAccess),
      _storage.delete(key: _kRefresh),
      _storage.delete(key: _kUserId),
      _storage.delete(key: _kTenantId),
      _storage.delete(key: _kRole),
      _storage.delete(key: _kName),
      _storage.delete(key: _kEmail),
    ]);
  }

  Future<bool> isBiometricEnabled() async {
    return (await _storage.read(key: _kBiometricEnabled)) == 'true';
  }

  Future<void> setBiometricEnabled(bool enabled) async {
    await _storage.write(key: _kBiometricEnabled, value: enabled ? 'true' : 'false');
  }

  Future<String?> readLocale() => _storage.read(key: _kLocale);

  Future<void> saveLocale(String code) => _storage.write(key: _kLocale, value: code);
}
