import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'config.dart';

class WsPositionDelta {
  const WsPositionDelta({
    required this.vehicleId,
    required this.tenantId,
    required this.lat,
    required this.lng,
    required this.speedKph,
    required this.heading,
    required this.ignition,
    required this.status,
    required this.deviceTime,
  });

  factory WsPositionDelta.fromJson(Map<String, dynamic> json) => WsPositionDelta(
        vehicleId: json['vehicleId'] as String,
        tenantId: json['tenantId'] as String,
        lat: (json['lat'] as num).toDouble(),
        lng: (json['lng'] as num).toDouble(),
        speedKph: (json['speedKph'] as num).toDouble(),
        heading: (json['heading'] as num).toInt(),
        ignition: json['ignition'] as bool?,
        status: json['status'] as String,
        deviceTime: json['deviceTime'] as String,
      );

  final String vehicleId;
  final String tenantId;
  final double lat;
  final double lng;
  final double speedKph;
  final int heading;
  final bool? ignition;
  final String status;
  final String deviceTime;
}

/// WebSocket manager for `/ws/v1`.
/// Authenticates exclusively via the first JSON frame (NEVER query-string token).
class LiveWsClient {
  LiveWsClient({
    required this.readAccessToken,
    this.url = AppConfig.wsUrl,
  });

  final Future<String?> Function() readAccessToken;
  final String url;

  final _deltas = StreamController<WsPositionDelta>.broadcast();
  Stream<WsPositionDelta> get positionDeltas => _deltas.stream;

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _sub;
  Timer? _reconnectTimer;
  int _retryAttempt = 0;
  bool _disposed = false;

  Future<void> connect() async {
    if (_disposed) return;
    final token = await readAccessToken();
    if (token == null || token.isEmpty) return;

    await _closeSocket();
    try {
      final channel = WebSocketChannel.connect(Uri.parse(url));
      _channel = channel;

      // Authenticate via first frame — never URL query string.
      channel.sink.add(jsonEncode({'type': 'auth', 'token': token}));
      _sub = channel.stream.listen(
        (raw) {
          _retryAttempt = 0;
          _handleMessage(raw.toString());
        },
        onError: (_) => _scheduleReconnect(),
        onDone: _scheduleReconnect,
      );
    } catch (_) {
      _scheduleReconnect();
    }
  }

  void subscribeFleet() {
    _channel?.sink.add(jsonEncode({'type': 'subscribe', 'scope': 'fleet'}));
  }

  void _handleMessage(String text) {
    try {
      final decoded = jsonDecode(text) as Map<String, dynamic>;
      final type = decoded['type'];
      if (type == 'auth.ok') {
        subscribeFleet();
      } else if (type == 'position.delta' && decoded['data'] is Map<String, dynamic>) {
        _deltas.add(WsPositionDelta.fromJson(decoded['data'] as Map<String, dynamic>));
      }
    } catch (_) {
      // Ignore malformed server message
    }
  }

  void _scheduleReconnect() {
    if (_disposed) return;
    _reconnectTimer?.cancel();
    final delaySec = min(30, pow(2, _retryAttempt).toInt());
    _retryAttempt = min(_retryAttempt + 1, 6);
    _reconnectTimer = Timer(Duration(seconds: delaySec), () {
      unawaited(connect());
    });
  }

  Future<void> _closeSocket() async {
    await _sub?.cancel();
    _sub = null;
    await _channel?.sink.close();
    _channel = null;
  }

  Future<void> dispose() async {
    _disposed = true;
    _reconnectTimer?.cancel();
    await _closeSocket();
    await _deltas.close();
  }
}
