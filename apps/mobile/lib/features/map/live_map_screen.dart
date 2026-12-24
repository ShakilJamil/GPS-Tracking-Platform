import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import '../../app/theme.dart';
import '../../core/config.dart';
import '../../core/map_adapter.dart';
import '../../core/time_format.dart';
import '../../l10n/app_localizations.dart';
import '../commands/command_sheet.dart';
import 'live_vehicles_provider.dart';

class LiveMapScreen extends ConsumerStatefulWidget {
  const LiveMapScreen({super.key});

  @override
  ConsumerState<LiveMapScreen> createState() => _LiveMapScreenState();
}

class _LiveMapScreenState extends ConsumerState<LiveMapScreen> {
  MapLibreMapController? _mapCtrl;
  double _currentZoom = 11.0;
  bool _styleReady = false;
  LiveVehicle? _selected;

  // Dhaka center default
  static const _dhaka = LatLng(23.8103, 90.4125);

  Future<void> _syncMarkers(List<LiveVehicle> vehicles) async {
    final ctrl = _mapCtrl;
    if (ctrl == null || !_styleReady) return;
    await ctrl.clearCircles();

    final points = vehicles
        .map((v) => ClusterPoint(id: v.vehicleId, lat: v.lat, lng: v.lng, status: v.status))
        .toList(growable: false);
    final clusters = clusterPoints(points, _currentZoom);

    for (final c in clusters) {
      final colorHex = c.isSingle
          ? _hexForStatus(c.items.first.status)
          : '#0F766E';
      await ctrl.addCircle(
        CircleOptions(
          geometry: LatLng(c.lat, c.lng),
          circleRadius: c.isSingle ? 9 : (12 + c.count.clamp(1, 20).toDouble() * 0.4),
          circleColor: colorHex,
          circleStrokeColor: '#FFFFFF',
          circleStrokeWidth: 2,
        ),
        {'clusterCount': c.count, 'vehicleId': c.isSingle ? c.items.first.id : ''},
      );
    }
  }

  String _hexForStatus(String status) {
    switch (status) {
      case 'moving':
        return '#16A34A';
      case 'idle':
        return '#D97706';
      case 'stopped':
        return '#2563EB';
      default:
        return '#64748B';
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final state = ref.watch(liveVehiclesProvider);
    final filtered = state.filtered;
    final counts = state.countsByStatus;

    ref.listen<LiveVehiclesState>(liveVehiclesProvider, (_, next) {
      unawaited(_syncMarkers(next.filtered));
    });

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.liveMap),
        actions: [
          IconButton(
            tooltip: l10n.addDevice,
            icon: const Icon(Icons.add_circle_outline),
            onPressed: () => context.push('/devices/claim'),
          ),
          IconButton(
            tooltip: l10n.settings,
            icon: const Icon(Icons.settings_outlined),
            onPressed: () => context.push('/settings'),
          ),
          IconButton(
            icon: const Icon(Icons.refresh),
            onPressed: () => ref.read(liveVehiclesProvider.notifier).refresh(),
          ),
        ],
      ),
      body: Column(
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Row(
              children: [
                _FilterChip(
                  label: '${l10n.statusAll} (${counts['all'] ?? 0})',
                  selected: state.statusFilter == 'all',
                  onTap: () => ref.read(liveVehiclesProvider.notifier).setFilter('all'),
                ),
                _FilterChip(
                  label: '${l10n.statusMoving} (${counts['moving'] ?? 0})',
                  selected: state.statusFilter == 'moving',
                  color: AppColors.moving,
                  onTap: () => ref.read(liveVehiclesProvider.notifier).setFilter('moving'),
                ),
                _FilterChip(
                  label: '${l10n.statusIdle} (${counts['idle'] ?? 0})',
                  selected: state.statusFilter == 'idle',
                  color: AppColors.idle,
                  onTap: () => ref.read(liveVehiclesProvider.notifier).setFilter('idle'),
                ),
                _FilterChip(
                  label: '${l10n.statusStopped} (${counts['stopped'] ?? 0})',
                  selected: state.statusFilter == 'stopped',
                  color: AppColors.stopped,
                  onTap: () => ref.read(liveVehiclesProvider.notifier).setFilter('stopped'),
                ),
                _FilterChip(
                  label: '${l10n.statusOffline} (${counts['offline'] ?? 0})',
                  selected: state.statusFilter == 'offline',
                  color: AppColors.offline,
                  onTap: () => ref.read(liveVehiclesProvider.notifier).setFilter('offline'),
                ),
              ],
            ),
          ),
          Expanded(
            child: Stack(
              children: [
                MapLibreMap(
                  styleString: AppConfig.mapStyleUrl,
                  initialCameraPosition: const CameraPosition(target: _dhaka, zoom: 11),
                  onMapCreated: (ctrl) {
                    _mapCtrl = ctrl;
                    ctrl.onCircleTapped.add((circle) {
                      final vid = circle.data?['vehicleId'] as String?;
                      if (vid == null || vid.isEmpty) {
                        ctrl.animateCamera(CameraUpdate.zoomIn());
                        return;
                      }
                      final match = filtered.where((v) => v.vehicleId == vid).firstOrNull;
                      if (match != null) setState(() => _selected = match);
                    });
                  },
                  onStyleLoadedCallback: () {
                    _styleReady = true;
                    unawaited(_syncMarkers(filtered));
                  },
                  onCameraIdle: () {
                    final zoom = _mapCtrl?.cameraPosition?.zoom;
                    if (zoom != null && (zoom - _currentZoom).abs() >= 0.5) {
                      _currentZoom = zoom;
                      unawaited(_syncMarkers(filtered));
                    }
                  },
                  attributionButtonMargins: const Point(8, 36),
                ),
                // Always-visible OSM + OpenFreeMap attribution required by license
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
                      child: Text(
                        AppConfig.mapAttribution,
                        style: TextStyle(fontSize: 10, color: Colors.black87),
                      ),
                    ),
                  ),
                ),
                if (state.error != null)
                  Positioned(
                    top: 8,
                    left: 12,
                    right: 12,
                    child: Card(
                      color: Theme.of(context).colorScheme.errorContainer,
                      child: Padding(
                        padding: const EdgeInsets.all(10),
                        child: Text(state.error!),
                      ),
                    ),
                  ),
                if (!state.loading && filtered.isEmpty)
                  Center(
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Text(l10n.noVehicles),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (_selected != null) _VehicleBottomCard(vehicle: _selected!, onClose: () => setState(() => _selected = null)),
        ],
      ),
    );
  }
}

class _FilterChip extends StatelessWidget {
  const _FilterChip({
    required this.label,
    required this.selected,
    required this.onTap,
    this.color,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: FilterChip(
        label: Text(label),
        selected: selected,
        selectedColor: color?.withValues(alpha: 0.2),
        onSelected: (_) => onTap(),
      ),
    );
  }
}

class _VehicleBottomCard extends StatelessWidget {
  const _VehicleBottomCard({required this.vehicle, required this.onClose});

  final LiveVehicle vehicle;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final ignText = vehicle.ignition == null
        ? l10n.ignitionUnknown
        : vehicle.ignition!
            ? l10n.ignitionOn
            : l10n.ignitionOff;
    final relayText = vehicle.relayState == 'cut'
        ? l10n.relayCut
        : vehicle.relayState == 'on'
            ? l10n.relayOn
            : l10n.relayUnknown;

    return Material(
      elevation: 8,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(radius: 6, backgroundColor: AppColors.forStatus(vehicle.status)),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    vehicle.plateNo == null ? vehicle.name : '${vehicle.name} · ${vehicle.plateNo}',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ),
                IconButton(icon: const Icon(Icons.close), onPressed: onClose),
              ],
            ),
            Wrap(
              spacing: 12,
              runSpacing: 4,
              children: [
                Text('${vehicle.speedKph.toStringAsFixed(0)} ${l10n.speedUnit}'),
                Text(ignText),
                Text(relayText),
              ],
            ),
            const SizedBox(height: 4),
            Text('${l10n.lastUpdate}: ${formatDhakaTime(vehicle.deviceTime)}', style: Theme.of(context).textTheme.bodySmall),
            Text('${l10n.coordinates}: ${formatCoords(vehicle.lat, vehicle.lng)}', style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilledButton.tonalIcon(
                  icon: const Icon(Icons.map_outlined),
                  label: Text(l10n.openInMaps),
                  onPressed: () => openInMapsApp(vehicle.lat, vehicle.lng),
                ),
                OutlinedButton.icon(
                  icon: const Icon(Icons.timeline),
                  label: Text(l10n.viewHistory),
                  onPressed: () => context.push('/vehicles/${vehicle.vehicleId}/history'),
                ),
                FilledButton.tonalIcon(
                  icon: const Icon(Icons.power_settings_new),
                  label: Text(l10n.cmdTitle),
                  onPressed: () => showModalBottomSheet<void>(
                    context: context,
                    isScrollControlled: true,
                    builder: (_) => CommandSheet(vehicle: vehicle),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
