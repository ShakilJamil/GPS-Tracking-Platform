import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/map_adapter.dart';
import '../../core/time_format.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';

class TripSummary {
  const TripSummary({
    required this.id,
    required this.startTime,
    required this.endTime,
    required this.startLat,
    required this.startLng,
    required this.endLat,
    required this.endLng,
    required this.distanceM,
    required this.maxSpeedKph,
    required this.idleSec,
  });

  factory TripSummary.fromJson(Map<String, dynamic> j) => TripSummary(
        id: j['id'] as String,
        startTime: j['startTime'] as String,
        endTime: j['endTime'] as String,
        startLat: (j['startLat'] as num).toDouble(),
        startLng: (j['startLng'] as num).toDouble(),
        endLat: (j['endLat'] as num).toDouble(),
        endLng: (j['endLng'] as num).toDouble(),
        distanceM: (j['distanceM'] as num).toInt(),
        maxSpeedKph: (j['maxSpeedKph'] as num).toDouble(),
        idleSec: (j['idleSec'] as num).toInt(),
      );

  final String id;
  final String startTime;
  final String endTime;
  final double startLat;
  final double startLng;
  final double endLat;
  final double endLng;
  final int distanceM;
  final double maxSpeedKph;
  final int idleSec;
}

class TripHistoryScreen extends ConsumerStatefulWidget {
  const TripHistoryScreen({super.key, required this.vehicleId});

  final String vehicleId;

  @override
  ConsumerState<TripHistoryScreen> createState() => _TripHistoryScreenState();
}

class _TripHistoryScreenState extends ConsumerState<TripHistoryScreen> {
  DateTimeRange _range = DateTimeRange(
    start: DateTime.now().toUtc().subtract(const Duration(days: 1)),
    end: DateTime.now().toUtc(),
  );
  List<TripSummary> _trips = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      final res = await api.dio.get<List<dynamic>>(
        '/vehicles/${widget.vehicleId}/trips',
        queryParameters: {
          'from': _range.start.toUtc().toIso8601String(),
          'to': _range.end.toUtc().toIso8601String(),
        },
      );
      setState(() {
        _trips = (res.data ?? [])
            .cast<Map<String, dynamic>>()
            .map(TripSummary.fromJson)
            .toList(growable: false);
        _loading = false;
      });
    } catch (err) {
      setState(() {
        _error = api.toApiException(err).message;
        _loading = false;
      });
    }
  }

  Future<void> _pickRange() async {
    final picked = await showDateRangePicker(
      context: context,
      firstDate: DateTime.now().subtract(const Duration(days: 365)),
      lastDate: DateTime.now(),
      initialDateRange: _range,
    );
    if (picked != null) {
      setState(() {
        _range = DateTimeRange(
          start: picked.start.toUtc(),
          end: picked.end.toUtc().add(const Duration(hours: 23, minutes: 59, seconds: 59)),
        );
      });
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.tripsTitle),
        actions: [
          IconButton(icon: const Icon(Icons.date_range), onPressed: _pickRange),
          IconButton(
            tooltip: l10n.playback,
            icon: const Icon(Icons.play_circle_outline),
            onPressed: () => context.push(
              '/vehicles/${widget.vehicleId}/playback'
              '?from=${Uri.encodeComponent(_range.start.toUtc().toIso8601String())}'
              '&to=${Uri.encodeComponent(_range.end.toUtc().toIso8601String())}',
            ),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : _trips.isEmpty
                  ? Center(child: Text(l10n.noTrips))
                  : ListView.builder(
                      padding: const EdgeInsets.all(12),
                      itemCount: _trips.length,
                      itemBuilder: (context, idx) {
                        final t = _trips[idx];
                        return Card(
                          child: ListTile(
                            title: Text(
                              '${formatDhakaTime(t.startTime)} → ${formatDhakaTime(t.endTime)}',
                              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                            ),
                            subtitle: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${l10n.distanceKm}: ${(t.distanceM / 1000).toStringAsFixed(2)} km · '
                                  '${l10n.maxSpeed}: ${t.maxSpeedKph.toStringAsFixed(0)} ${l10n.speedUnit} · '
                                  '${l10n.idleTime}: ${(t.idleSec / 60).round()} min',
                                ),
                                Text('Start: ${formatCoords(t.startLat, t.startLng)}'),
                                Text('End: ${formatCoords(t.endLat, t.endLng)}'),
                              ],
                            ),
                            trailing: IconButton(
                              tooltip: l10n.openInMaps,
                              icon: const Icon(Icons.map_outlined),
                              onPressed: () => openInMapsApp(t.endLat, t.endLng),
                            ),
                            onTap: () => context.push(
                              '/vehicles/${widget.vehicleId}/playback'
                              '?from=${Uri.encodeComponent(t.startTime)}'
                              '&to=${Uri.encodeComponent(t.endTime)}',
                            ),
                          ),
                        );
                      },
                    ),
    );
  }
}
