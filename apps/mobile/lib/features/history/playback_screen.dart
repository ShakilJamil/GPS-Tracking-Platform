import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import '../../core/config.dart';
import '../../core/map_adapter.dart';
import '../../core/time_format.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';

class PlaybackPoint {
  const PlaybackPoint({
    required this.deviceTime,
    required this.lat,
    required this.lng,
    required this.speedKph,
    required this.ignition,
  });

  factory PlaybackPoint.fromJson(Map<String, dynamic> j) => PlaybackPoint(
        deviceTime: j['deviceTime'] as String,
        lat: (j['lat'] as num).toDouble(),
        lng: (j['lng'] as num).toDouble(),
        speedKph: (j['speedKph'] as num).toDouble(),
        ignition: j['ignition'] as bool?,
      );

  final String deviceTime;
  final double lat;
  final double lng;
  final double speedKph;
  final bool? ignition;
}

class PlaybackScreen extends ConsumerStatefulWidget {
  const PlaybackScreen({
    super.key,
    required this.vehicleId,
    required this.fromIso,
    required this.toIso,
  });

  final String vehicleId;
  final String fromIso;
  final String toIso;

  @override
  ConsumerState<PlaybackScreen> createState() => _PlaybackScreenState();
}

class _PlaybackScreenState extends ConsumerState<PlaybackScreen> {
  MapLibreMapController? _mapCtrl;
  bool _styleReady = false;
  Circle? _marker;
  List<PlaybackPoint> _points = const [];
  int _index = 0;
  bool _playing = false;
  int _speedMultiplier = 2;
  Timer? _timer;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadAllPages();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _loadAllPages() async {
    final api = ref.read(apiClientProvider);
    final collected = <PlaybackPoint>[];
    String? cursor;
    try {
      for (var page = 0; page < 10; page++) {
        final res = await api.dio.get<Map<String, dynamic>>(
          '/vehicles/${widget.vehicleId}/positions',
          queryParameters: {
            'from': widget.fromIso,
            'to': widget.toIso,
            'limit': 500,
            if (cursor != null) 'cursor': cursor,
          },
        );
        final body = res.data ?? {};
        final pts = (body['points'] as List<dynamic>? ?? [])
            .cast<Map<String, dynamic>>()
            .map(PlaybackPoint.fromJson);
        collected.addAll(pts);
        cursor = body['nextCursor'] as String?;
        if (cursor == null) break;
      }
      if (!mounted) return;
      setState(() {
        _points = collected;
        _loading = false;
      });
      await _renderRoute();
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _error = api.toApiException(err).message;
        _loading = false;
      });
    }
  }

  Future<void> _renderRoute() async {
    final ctrl = _mapCtrl;
    if (ctrl == null || !_styleReady || _points.isEmpty) return;
    await ctrl.clearLines();
    await ctrl.clearCircles();

    await ctrl.addLine(
      LineOptions(
        geometry: _points.map((p) => LatLng(p.lat, p.lng)).toList(growable: false),
        lineColor: '#0F766E',
        lineWidth: 4,
      ),
    );
    _marker = await ctrl.addCircle(
      CircleOptions(
        geometry: LatLng(_points.first.lat, _points.first.lng),
        circleRadius: 8,
        circleColor: '#DC2626',
        circleStrokeColor: '#FFFFFF',
        circleStrokeWidth: 2,
      ),
    );
    await ctrl.moveCamera(
      CameraUpdate.newLatLngZoom(LatLng(_points.first.lat, _points.first.lng), 14),
    );
  }

  Future<void> _moveToIndex(int i) async {
    if (_points.isEmpty) return;
    final clamped = i.clamp(0, _points.length - 1);
    setState(() => _index = clamped);
    final p = _points[clamped];
    if (_mapCtrl != null && _marker != null) {
      await _mapCtrl!.updateCircle(
        _marker!,
        CircleOptions(geometry: LatLng(p.lat, p.lng)),
      );
    }
  }

  void _togglePlay() {
    if (_playing) {
      _timer?.cancel();
      setState(() => _playing = false);
      return;
    }
    if (_points.length < 2) return;
    setState(() => _playing = true);
    _timer = Timer.periodic(Duration(milliseconds: (1000 / _speedMultiplier).round()), (_) {
      if (_index + 1 >= _points.length) {
        _timer?.cancel();
        if (mounted) setState(() => _playing = false);
        return;
      }
      unawaited(_moveToIndex(_index + 1));
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final current = _points.isEmpty ? null : _points[_index];

    return Scaffold(
      appBar: AppBar(title: Text(l10n.playback)),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : Column(
                  children: [
                    Expanded(
                      child: Stack(
                        children: [
                          MapLibreMap(
                            styleString: AppConfig.mapStyleUrl,
                            initialCameraPosition: CameraPosition(
                              target: current != null
                                  ? LatLng(current.lat, current.lng)
                                  : const LatLng(23.8103, 90.4125),
                              zoom: 13,
                            ),
                            onMapCreated: (c) => _mapCtrl = c,
                            onStyleLoadedCallback: () {
                              _styleReady = true;
                              unawaited(_renderRoute());
                            },
                          ),
                          Positioned(
                            left: 8,
                            bottom: 8,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.88),
                                borderRadius: BorderRadius.circular(4),
                              ),
                              child: const Padding(
                                padding: EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                child: Text(AppConfig.mapAttribution, style: TextStyle(fontSize: 10)),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (current != null)
                      Material(
                        elevation: 8,
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Text(formatDhakaTime(current.deviceTime)),
                                  Text('${current.speedKph.toStringAsFixed(0)} ${l10n.speedUnit}'),
                                ],
                              ),
                              Slider(
                                value: _index.toDouble(),
                                max: (_points.length - 1).clamp(1, 100000).toDouble(),
                                onChanged: (v) => unawaited(_moveToIndex(v.round())),
                              ),
                              Row(
                                children: [
                                  FilledButton.icon(
                                    icon: Icon(_playing ? Icons.pause : Icons.play_arrow),
                                    label: Text(_playing ? l10n.pause : l10n.play),
                                    onPressed: _togglePlay,
                                  ),
                                  const SizedBox(width: 8),
                                  DropdownButton<int>(
                                    value: _speedMultiplier,
                                    items: const [1, 2, 4, 8]
                                        .map((m) => DropdownMenuItem(value: m, child: Text('${m}x')))
                                        .toList(),
                                    onChanged: (v) {
                                      if (v == null) return;
                                      setState(() => _speedMultiplier = v);
                                      if (_playing) {
                                        _togglePlay();
                                        _togglePlay();
                                      }
                                    },
                                  ),
                                  const Spacer(),
                                  IconButton(
                                    tooltip: l10n.openInMaps,
                                    icon: const Icon(Icons.map_outlined),
                                    onPressed: () => openInMapsApp(current.lat, current.lng),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
    );
  }
}
