import 'package:flutter_test/flutter_test.dart';
import 'package:gps_tracker_mobile/core/ws_client.dart';
import 'package:gps_tracker_mobile/features/map/live_vehicles_provider.dart';

void main() {
  const baseVehicle = LiveVehicle(
    vehicleId: 'v-1',
    tenantId: 't-1',
    deviceId: 'd-1',
    imei: '860000000000009',
    name: 'Dhaka Truck',
    plateNo: 'DHA-11',
    lat: 23.81,
    lng: 90.41,
    speedKph: 0,
    heading: 0,
    ignition: false,
    relayState: 'on',
    status: 'stopped',
    deviceTime: '2026-12-24T10:00:00.000Z',
    receivedAt: '2026-12-24T10:00:01.000Z',
  );

  test('applies WebSocket delta without dropping metadata', () {
    final updated = baseVehicle.applyDelta(
      const WsPositionDelta(
        vehicleId: 'v-1',
        tenantId: 't-1',
        lat: 23.82,
        lng: 90.42,
        speedKph: 38,
        heading: 90,
        ignition: true,
        status: 'moving',
        deviceTime: '2026-12-24T10:00:10.000Z',
      ),
    );
    expect(updated.lat, 23.82);
    expect(updated.speedKph, 38);
    expect(updated.status, 'moving');
    expect(updated.imei, '860000000000009');
    expect(updated.relayState, 'on');
  });

  test('computes status counts and filter list', () {
    const state = LiveVehiclesState(
      vehicles: [baseVehicle],
      statusFilter: 'moving',
    );
    expect(state.countsByStatus['stopped'], 1);
    expect(state.countsByStatus['moving'], 0);
    expect(state.filtered, isEmpty);
  });
}
