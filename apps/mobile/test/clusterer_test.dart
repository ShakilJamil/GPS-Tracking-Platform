import 'package:flutter_test/flutter_test.dart';
import 'package:gps_tracker_mobile/core/map_adapter.dart';

void main() {
  const sample = [
    ClusterPoint(id: 'v1', lat: 23.8100, lng: 90.4100, status: 'moving'),
    ClusterPoint(id: 'v2', lat: 23.8105, lng: 90.4105, status: 'idle'),
    ClusterPoint(id: 'v3', lat: 22.3569, lng: 91.7832, status: 'stopped'), // Chattogram
  ];

  test('clusters nearby Dhaka vehicles at city zoom', () {
    final clusters = clusterPoints(sample, 10);
    expect(clusters.length, 2);
    final counts = clusters.map((c) => c.count).toList()..sort();
    expect(counts, [1, 2]);
  });

  test('splits all points individually at high street zoom', () {
    final clusters = clusterPoints(sample, 16);
    expect(clusters.length, 3);
    expect(clusters.every((c) => c.isSingle), isTrue);
  });

  test('handles empty input', () {
    expect(clusterPoints(const [], 10), isEmpty);
  });
}
