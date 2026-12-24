/// UTC -> Asia/Dhaka (UTC+06:00, no DST in Bangladesh) formatting helpers.
String formatDhakaTime(String utcIso) {
  final parsed = DateTime.tryParse(utcIso);
  if (parsed == null) return utcIso;
  final dhaka = parsed.toUtc().add(const Duration(hours: 6));
  String two(int n) => n.toString().padLeft(2, '0');
  return '${dhaka.year}-${two(dhaka.month)}-${two(dhaka.day)} '
      '${two(dhaka.hour)}:${two(dhaka.minute)}:${two(dhaka.second)} BST';
}

/// Validates a 15-digit IMEI using the standard Luhn checksum.
bool isValidImei(String imei) {
  final trimmed = imei.trim();
  if (!RegExp(r'^\d{15}$').hasMatch(trimmed)) return false;
  var sum = 0;
  for (var i = 0; i < 15; i++) {
    var digit = int.parse(trimmed[i]);
    if (i.isOdd) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 == 0;
}

String formatCoords(double lat, double lng) {
  return '${lat.toStringAsFixed(6)}, ${lng.toStringAsFixed(6)}';
}

/// Builds free, open map links — never Google Maps or a paid geocoding API.
Uri buildGeoUri(double lat, double lng) {
  final latStr = lat.toStringAsFixed(6);
  final lngStr = lng.toStringAsFixed(6);
  return Uri.parse('geo:$latStr,$lngStr?q=$latStr,$lngStr');
}

Uri buildOsmUrl(double lat, double lng) {
  final latStr = lat.toStringAsFixed(6);
  final lngStr = lng.toStringAsFixed(6);
  return Uri.parse(
    'https://www.openstreetmap.org/?mlat=$latStr&mlon=$lngStr#map=16/$latStr/$lngStr',
  );
}
