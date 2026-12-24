import 'package:url_launcher/url_launcher.dart';
import 'time_format.dart';

/// Opens coordinates in any installed maps app via open `geo:` URI, falling
/// back to OpenStreetMap in the browser. Zero Google Maps / geocoding APIs.
Future<bool> openInMapsApp(double lat, double lng) async {
  final geo = buildGeoUri(lat, lng);
  if (await canLaunchUrl(geo)) {
    return launchUrl(geo, mode: LaunchMode.externalApplication);
  }
  final osm = buildOsmUrl(lat, lng);
  return launchUrl(osm, mode: LaunchMode.externalApplication);
}

class ClusterPoint {
  const ClusterPoint({
    required this.id,
    required this.lat,
    required this.lng,
    required this.status,
  });

  final String id;
  final double lat;
  final double lng;
  final String status;
}

class MapCluster {
  const MapCluster({
    required this.lat,
    required this.lng,
    required this.items,
  });

  final double lat;
  final double lng;
  final List<ClusterPoint> items;

  bool get isSingle => items.length == 1;
  int get count => items.length;
}

/// Pure Dart spatial grid clusterer (provider-agnostic & unit-testable).
/// Groups nearby vehicles into clusters at lower zoom levels so thousands of
/// markers stay responsive without requiring vendor clustering plugins.
List<MapCluster> clusterPoints(List<ClusterPoint> points, double zoom) {
  if (points.isEmpty) return const [];
  if (zoom >= 15) {
    return points
        .map((p) => MapCluster(lat: p.lat, lng: p.lng, items: [p]))
        .toList(growable: false);
  }

  // Cell size in degrees roughly shrinks by half per zoom level.
  final cellDeg = zoom <= 6
      ? 1.5
      : zoom <= 8
          ? 0.5
          : zoom <= 10
              ? 0.12
              : zoom <= 12
                  ? 0.03
                  : 0.008;

  final buckets = <String, List<ClusterPoint>>{};
  for (final p in points) {
    final gx = (p.lat / cellDeg).floor();
    final gy = (p.lng / cellDeg).floor();
    buckets.putIfAbsent('$gx:$gy', () => []).add(p);
  }

  return buckets.values.map((group) {
    final avgLat = group.fold<double>(0, (s, p) => s + p.lat) / group.length;
    final avgLng = group.fold<double>(0, (s, p) => s + p.lng) / group.length;
    return MapCluster(lat: avgLat, lng: avgLng, items: group);
  }).toList(growable: false);
}
