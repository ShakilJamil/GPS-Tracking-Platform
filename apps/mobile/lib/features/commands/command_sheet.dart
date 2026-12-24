import 'dart:async';
import 'dart:math';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';
import '../../app/theme.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../map/live_vehicles_provider.dart';

String _newIdempotencyKey() {
  final rnd = Random.secure();
  final bytes = List<int>.generate(16, (_) => rnd.nextInt(256));
  return bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
}

/// Safety-critical bottom sheet for engine cut-off and restore.
/// Shows success ONLY when the server reports `state == "acknowledged"` (device ACK).
class CommandSheet extends ConsumerStatefulWidget {
  const CommandSheet({super.key, required this.vehicle});

  final LiveVehicle vehicle;

  @override
  ConsumerState<CommandSheet> createState() => _CommandSheetState();
}

class _CommandSheetState extends ConsumerState<CommandSheet> {
  final _localAuth = LocalAuthentication();
  final _secretCtrl = TextEditingController();
  String _action = 'engine_cutoff';
  String _method = 'pin';
  bool _confirmed = false;
  bool _queueIfMoving = false;
  bool _busy = false;
  String? _commandId;
  String? _state;
  String? _reason;
  Timer? _pollTimer;

  @override
  void dispose() {
    _pollTimer?.cancel();
    _secretCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context)!;
    if (!_confirmed || _secretCtrl.text.isEmpty) return;
    setState(() {
      _busy = true;
      _state = 'requested';
      _reason = null;
    });

    // Optional device biometric prompt before using PIN/password step-up on device.
    if (ref.read(authControllerProvider).biometricEnabled) {
      try {
        final ok = await _localAuth.authenticate(
          localizedReason: l10n.cmdBiometricPrompt,
          options: const AuthenticationOptions(biometricOnly: true, stickyAuth: true),
        );
        if (!ok) {
          if (mounted) setState(() { _busy = false; _state = null; });
          return;
        }
      } catch (_) {
        // Proceed with server-enforced PIN/password step-up.
      }
    }

    final api = ref.read(apiClientProvider);
    try {
      final stepUpRes = await api.dio.post<Map<String, dynamic>>(
        '/auth/step-up',
        data: {
          'vehicleId': widget.vehicle.vehicleId,
          'action': _action,
          'method': _method,
          'secret': _secretCtrl.text,
        },
      );
      final stepUpToken = stepUpRes.data!['stepUpToken'] as String;
      final endpoint = _action == 'engine_cutoff'
          ? '/vehicles/${widget.vehicle.vehicleId}/commands/engine-cutoff'
          : '/vehicles/${widget.vehicle.vehicleId}/commands/engine-restore';
      final res = await api.dio.post<Map<String, dynamic>>(
        endpoint,
        data: {
          'confirmed': true,
          if (_action == 'engine_cutoff') 'queueIfUnsafe': _queueIfMoving,
        },
        options: Options(
          headers: {
            'Idempotency-Key': _newIdempotencyKey(),
            'X-Step-Up-Token': stepUpToken,
          },
        ),
      );
      final body = res.data!;
      final id = body['id'] as String;
      final st = body['state'] as String;
      if (!mounted) return;
      setState(() {
        _commandId = id;
        _state = st;
        _reason = body['failureReason'] as String?;
        _busy = false;
      });
      if (st == 'queued' || st == 'sent' || st == 'requested') {
        _startPolling(id);
      }
    } catch (err) {
      final apiErr = api.toApiException(err);
      if (!mounted) return;
      setState(() {
        _state = 'failed';
        _reason = '${apiErr.code}: ${apiErr.message}';
        _busy = false;
      });
    }
  }

  void _startPolling(String id) {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 2), (_) async {
      final api = ref.read(apiClientProvider);
      try {
        final res = await api.dio.get<Map<String, dynamic>>('/commands/$id');
        final st = res.data!['state'] as String;
        final reason = res.data!['failureReason'] as String?;
        if (!mounted) return;
        setState(() {
          _state = st;
          _reason = reason;
        });
        if (st == 'acknowledged' || st == 'failed' || st == 'expired') {
          _pollTimer?.cancel();
          await ref.read(liveVehiclesProvider.notifier).refresh();
        }
      } catch (_) {
        // Keep polling until terminal or sheet dismissed
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final isCutoff = _action == 'engine_cutoff';

    return Padding(
      padding: EdgeInsets.fromLTRB(20, 16, 20, MediaQuery.of(context).viewInsets.bottom + 20),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l10n.cmdTitle, style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(value: 'engine_cutoff', label: Text(l10n.cmdCutoff)),
                ButtonSegment(value: 'engine_restore', label: Text(l10n.cmdRestore)),
              ],
              selected: {_action},
              onSelectionChanged: (sel) => setState(() {
                _action = sel.first;
                _confirmed = false;
              }),
            ),
            const SizedBox(height: 10),
            if (isCutoff)
              Card(
                color: Theme.of(context).colorScheme.errorContainer,
                child: Padding(
                  padding: const EdgeInsets.all(10),
                  child: Text(
                    '${l10n.cmdCutoffWarning}\n${widget.vehicle.speedKph.toStringAsFixed(0)} ${l10n.speedUnit}',
                    style: TextStyle(color: Theme.of(context).colorScheme.onErrorContainer),
                  ),
                ),
              ),
            if (isCutoff)
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(l10n.cmdQueueIfMoving),
                value: _queueIfMoving,
                onChanged: (v) => setState(() => _queueIfMoving = v),
              ),
            const SizedBox(height: 8),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(value: 'pin', label: Text(l10n.cmdMethodPin)),
                ButtonSegment(value: 'password', label: Text(l10n.passwordLabel)),
              ],
              selected: {_method},
              onSelectionChanged: (sel) => setState(() => _method = sel.first),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _secretCtrl,
              obscureText: true,
              keyboardType: _method == 'pin' ? TextInputType.number : TextInputType.visiblePassword,
              decoration: InputDecoration(
                labelText: _method == 'pin' ? l10n.cmdMethodPin : l10n.passwordLabel,
              ),
            ),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: _confirmed,
              title: Text(isCutoff ? l10n.cmdConfirmCutoff : l10n.cmdConfirmRestore),
              onChanged: (v) => setState(() => _confirmed = v ?? false),
            ),
            if (_state != null) _StatusBanner(state: _state!, reason: _reason, commandId: _commandId),
            const SizedBox(height: 12),
            FilledButton(
              style: isCutoff ? FilledButton.styleFrom(backgroundColor: AppColors.danger) : null,
              onPressed: _busy || !_confirmed ? null : _submit,
              child: _busy
                  ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                  : Text(isCutoff ? l10n.cmdCutoff : l10n.cmdRestore),
            ),
          ],
        ),
      ),
    );
  }
}

class _StatusBanner extends StatelessWidget {
  const _StatusBanner({required this.state, this.reason, this.commandId});

  final String state;
  final String? reason;
  final String? commandId;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    // Show green success ONLY after explicit device ACK!
    final (Color bg, String label) = switch (state) {
      'acknowledged' => (AppColors.moving.withValues(alpha: 0.15), l10n.cmdStateAcked),
      'sent' => (AppColors.stopped.withValues(alpha: 0.15), l10n.cmdStateSent),
      'queued' => (AppColors.idle.withValues(alpha: 0.15), l10n.cmdStateQueued),
      'expired' => (AppColors.idle.withValues(alpha: 0.25), l10n.cmdStateExpiredUnknown),
      'failed' => (AppColors.danger.withValues(alpha: 0.15), l10n.cmdStateFailed),
      _ => (Colors.black12, l10n.cmdStateRequested),
    };
    return Container(
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
          if (reason != null) Text(reason!, style: const TextStyle(fontSize: 12)),
          if (commandId != null) Text('ID: $commandId', style: const TextStyle(fontSize: 10)),
        ],
      ),
    );
  }
}
