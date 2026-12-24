import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../../core/time_format.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../map/live_vehicles_provider.dart';

class ClaimDeviceScreen extends ConsumerStatefulWidget {
  const ClaimDeviceScreen({super.key});

  @override
  ConsumerState<ClaimDeviceScreen> createState() => _ClaimDeviceScreenState();
}

class _ClaimDeviceScreenState extends ConsumerState<ClaimDeviceScreen> {
  final _formKey = GlobalKey<FormState>();
  final _imeiCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _plateCtrl = TextEditingController();
  bool _scanning = false;
  bool _submitting = false;
  String? _message;
  bool _isError = false;

  @override
  void dispose() {
    _imeiCtrl.dispose();
    _nameCtrl.dispose();
    _plateCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _submitting = true;
      _message = null;
    });
    final api = ref.read(apiClientProvider);
    final l10n = AppLocalizations.of(context)!;
    try {
      await api.dio.post<Map<String, dynamic>>(
        '/devices/claim',
        data: {
          'imei': _imeiCtrl.text.trim(),
          if (_nameCtrl.text.trim().isNotEmpty) 'vehicleName': _nameCtrl.text.trim(),
          if (_plateCtrl.text.trim().isNotEmpty) 'plateNo': _plateCtrl.text.trim(),
        },
      );
      await ref.read(liveVehiclesProvider.notifier).refresh();
      if (mounted) {
        setState(() {
          _isError = false;
          _message = l10n.deviceClaimed;
        });
      }
    } catch (err) {
      final apiErr = api.toApiException(err);
      if (mounted) {
        setState(() {
          _isError = true;
          _message = apiErr.message;
        });
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    return Scaffold(
      appBar: AppBar(title: Text(l10n.claimTitle)),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          if (_scanning)
            SizedBox(
              height: 260,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: MobileScanner(
                  onDetect: (capture) {
                    final raw = capture.barcodes.firstOrNull?.rawValue;
                    if (raw == null) return;
                    final digits = RegExp(r'\d{15}').firstMatch(raw)?.group(0);
                    if (digits != null) {
                      setState(() {
                        _imeiCtrl.text = digits;
                        _scanning = false;
                      });
                    }
                  },
                ),
              ),
            )
          else
            OutlinedButton.icon(
              icon: const Icon(Icons.qr_code_scanner),
              label: Text(l10n.scanQr),
              onPressed: () => setState(() => _scanning = true),
            ),
          const SizedBox(height: 16),
          Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextFormField(
                  controller: _imeiCtrl,
                  keyboardType: TextInputType.number,
                  maxLength: 15,
                  decoration: InputDecoration(labelText: l10n.imeiLabel),
                  validator: (v) => v != null && isValidImei(v) ? null : l10n.invalidImei,
                ),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _nameCtrl,
                  decoration: InputDecoration(labelText: l10n.vehicleNameLabel),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: _plateCtrl,
                  decoration: InputDecoration(labelText: l10n.plateNoLabel),
                ),
                const SizedBox(height: 20),
                if (_message != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Text(
                      _message!,
                      style: TextStyle(
                        color: _isError
                            ? Theme.of(context).colorScheme.error
                            : Theme.of(context).colorScheme.primary,
                      ),
                    ),
                  ),
                FilledButton(
                  onPressed: _submitting ? null : _submit,
                  child: Text(l10n.claimSubmit),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
