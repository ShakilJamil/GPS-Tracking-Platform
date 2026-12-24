import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/ws_client.dart';
import '../auth/auth_controller.dart';

class LiveVehicle {
  const LiveVehicle({
    required this.vehicleId,
    required this.tenantId,
    required this.deviceId,
    required this.imei,
    required this.name,
    required this.plateNo,
    required this.lat,
    required this.lng,
    required this.speedKph,
    required this.heading,
    required this.ignition,
    required this.relayState,
    required this.status,
    required this.deviceTime,
    required this.receivedAt,
  });

  factory LiveVehicle.fromJson(Map<String, dynamic> j) => LiveVehicle(
        vehicleId: j['vehicleId'] as String,
        tenantId: j['tenantId'] as String,
        deviceId: j['deviceId'] as String,
        imei: j['imei'] as String,
        name: j['name'] as String,
        plateNo: j['plateNo'] as String?,
        lat: (j['lat'] as num).toDouble(),
        lng: (j['lng'] as num).toDouble(),
        speedKph: (j['speedKph'] as num).toDouble(),
        heading: (j['heading'] as num).toInt(),
        ignition: j['ignition'] as bool?,
        relayState: (j['relayState'] as String?) ?? 'unknown',
        status: j['status'] as String,
        deviceTime: j['deviceTime'] as String,
        receivedAt: j['receivedAt'] as String,
      );

  LiveVehicle applyDelta(WsPositionDelta d) => LiveVehicle(
        vehicleId: vehicleId,
        tenantId: tenantId,
        deviceId: deviceId,
        imei: imei,
        name: name,
        plateNo: plateNo,
        lat: d.lat,
        lng: d.lng,
        speedKph: d.speedKph,
        heading: d.heading,
        ignition: d.ignition,
        relayState: relayState,
        status: d.status,
        deviceTime: d.deviceTime,
        receivedAt: DateTime.now().toUtc().toIso8601String(),
      );

  final String vehicleId;
  final String tenantId;
  final String deviceId;
  final String imei;
  final String name;
  final String? plateNo;
  final double lat;
  final double lng;
  final double speedKph;
  final int heading;
  final bool? ignition;
  final String relayState;
  final String status;
  final String deviceTime;
  final String receivedAt;
}

class LiveVehiclesState {
  const LiveVehiclesState({
    this.vehicles = const [],
    this.loading = false,
    this.error,
    this.statusFilter = 'all',
  });

  final List<LiveVehicle> vehicles;
  final bool loading;
  final String? error;
  final String statusFilter;

  List<LiveVehicle> get filtered {
    if (statusFilter == 'all') return vehicles;
    return vehicles.where((v) => v.status == statusFilter).toList(growable: false);
  }

  Map<String, int> get countsByStatus {
    final map = <String, int>{'all': vehicles.length, 'moving': 0, 'idle': 0, 'stopped': 0, 'offline': 0};
    for (final v in vehicles) {
      map[v.status] = (map[v.status] ?? 0) + 1;
    }
    return map;
  }
}

final liveVehiclesProvider =
    NotifierProvider<LiveVehiclesNotifier, LiveVehiclesState>(LiveVehiclesNotifier.new);

class LiveVehiclesNotifier extends Notifier<LiveVehiclesState> {
  StreamSubscription<WsPositionDelta>? _wsSub;

  @override
  LiveVehiclesState build() {
    final ws = ref.watch(wsClientProvider);
    _wsSub?.cancel();
    _wsSub = ws.positionDeltas.listen(applyWsDelta);
    ref.onDispose(() => _wsSub?.cancel());
    Future.microtask(refresh);
    return const LiveVehiclesState(loading: true);
  }

  Future<void> refresh() async {
    state = LiveVehiclesState(
      vehicles: state.vehicles,
      loading: true,
      statusFilter: state.statusFilter,
    );
    final api = ref.read(apiClientProvider);
    try {
      final res = await api.dio.get<List<dynamic>>('/vehicles/live');
      final list = (res.data ?? [])
          .cast<Map<String, dynamic>>()
          .map(LiveVehicle.fromJson)
          .toList(growable: false);
      state = LiveVehiclesState(
        vehicles: list,
        loading: false,
        statusFilter: state.statusFilter,
      );
    } catch (err) {
      state = LiveVehiclesState(
        vehicles: state.vehicles,
        loading: false,
        error: api.toApiException(err).message,
        statusFilter: state.statusFilter,
      );
    }
  }

  void applyWsDelta(WsPositionDelta delta) {
    final next = [
      for (final v in state.vehicles)
        if (v.vehicleId == delta.vehicleId) v.applyDelta(delta) else v,
    ];
    state = LiveVehiclesState(
      vehicles: next,
      loading: state.loading,
      error: state.error,
      statusFilter: state.statusFilter,
    );
  }

  void setFilter(String filter) {
    state = LiveVehiclesState(
      vehicles: state.vehicles,
      loading: state.loading,
      error: state.error,
      statusFilter: filter,
    );
  }
}
