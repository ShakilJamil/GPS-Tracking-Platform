import 'dart:async';
import 'package:dio/dio.dart';
import 'config.dart';
import 'secure_store.dart';

class ApiException implements Exception {
  const ApiException({
    required this.code,
    required this.message,
    this.statusCode,
  });

  final String code;
  final String message;
  final int? statusCode;

  @override
  String toString() => 'ApiException($code, $statusCode): $message';
}

/// Dio HTTP client with Bearer JWT injection and single-flight refresh rotation.
class ApiClient {
  ApiClient({
    required this.store,
    required this.onSessionExpired,
    String baseUrl = AppConfig.apiBaseUrl,
  }) : dio = Dio(
          BaseOptions(
            baseUrl: baseUrl,
            connectTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 15),
            headers: {'content-type': 'application/json'},
          ),
        ) {
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) async {
          final isAuthCall = options.path.startsWith('/auth/login') ||
              options.path.startsWith('/auth/refresh');
          if (!isAuthCall) {
            final session = await store.readSession();
            if (session != null) {
              options.headers['authorization'] = 'Bearer ${session.accessToken}';
            }
          }
          handler.next(options);
        },
        onError: (err, handler) async {
          final status = err.response?.statusCode;
          final isRefresh = err.requestOptions.path.startsWith('/auth/refresh');
          final isLogin = err.requestOptions.path.startsWith('/auth/login');
          final alreadyRetried = err.requestOptions.extra['retried'] == true;

          if (status == 401 && !isRefresh && !isLogin && !alreadyRetried) {
            final refreshed = await _refreshSingleFlight();
            if (refreshed != null) {
              final retryOpts = err.requestOptions;
              retryOpts.extra['retried'] = true;
              retryOpts.headers['authorization'] = 'Bearer ${refreshed.accessToken}';
              try {
                final retryRes = await dio.fetch<dynamic>(retryOpts);
                handler.resolve(retryRes);
                return;
              } on DioException catch (retryErr) {
                handler.next(retryErr);
                return;
              }
            }
            await store.clearSession();
            onSessionExpired();
          }
          handler.next(err);
        },
      ),
    );
  }

  final Dio dio;
  final SecureSessionStore store;
  final void Function() onSessionExpired;
  Completer<SessionTokens?>? _refreshCompleter;

  Future<SessionTokens?> _refreshSingleFlight() async {
    if (_refreshCompleter != null) {
      return _refreshCompleter!.future;
    }
    final completer = Completer<SessionTokens?>();
    _refreshCompleter = completer;
    try {
      final session = await store.readSession();
      if (session == null) {
        completer.complete(null);
        return null;
      }
      final res = await dio.post<Map<String, dynamic>>(
        '/auth/refresh',
        data: {'refreshToken': session.refreshToken},
      );
      final body = res.data;
      if (body == null) {
        completer.complete(null);
        return null;
      }
      final user = body['user'] as Map<String, dynamic>;
      final next = SessionTokens(
        accessToken: body['accessToken'] as String,
        refreshToken: body['refreshToken'] as String,
        userId: user['id'] as String,
        tenantId: user['tenantId'] as String,
        role: user['role'] as String,
        name: user['name'] as String,
        email: user['email'] as String,
      );
      await store.saveSession(next);
      completer.complete(next);
      return next;
    } catch (_) {
      completer.complete(null);
      return null;
    } finally {
      _refreshCompleter = null;
    }
  }

  ApiException toApiException(Object error) {
    if (error is DioException) {
      final data = error.response?.data;
      if (data is Map<String, dynamic> && data['code'] is String) {
        return ApiException(
          code: data['code'] as String,
          message: (data['message'] ?? 'Request failed').toString(),
          statusCode: error.response?.statusCode,
        );
      }
      return ApiException(
        code: 'NETWORK_ERROR',
        message: error.message ?? 'Network error',
        statusCode: error.response?.statusCode,
      );
    }
    return ApiException(code: 'UNKNOWN_ERROR', message: error.toString());
  }
}
