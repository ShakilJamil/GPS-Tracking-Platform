import 'package:flutter_test/flutter_test.dart';
import 'package:gps_tracker_mobile/core/time_format.dart';

void main() {
  test('formats UTC ISO timestamp as Asia/Dhaka (+06:00)', () {
    expect(
      formatDhakaTime('2026-12-24T10:00:05.000Z'),
      '2026-12-24 16:00:05 BST',
    );
  });

  test('validates Luhn IMEI checksum', () {
    expect(isValidImei('860000000000009'), isTrue);
    expect(isValidImei('860000000000008'), isFalse);
    expect(isValidImei('12345'), isFalse);
  });

  test('builds open geo: and OpenStreetMap links with no Google references', () {
    final geo = buildGeoUri(23.8103, 90.4125).toString();
    final osm = buildOsmUrl(23.8103, 90.4125).toString();
    expect(geo, 'geo:23.810300,90.412500?q=23.810300,90.412500');
    expect(osm, contains('openstreetmap.org'));
    expect(osm.toLowerCase(), isNot(contains('google')));
  });
}
