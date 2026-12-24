import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';

class BiometricLockScreen extends ConsumerWidget {
  const BiometricLockScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.fingerprint, size: 72),
                const SizedBox(height: 16),
                Text(l10n.biometricPrompt, style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: 24),
                FilledButton.icon(
                  icon: const Icon(Icons.lock_open),
                  label: Text(l10n.unlockButton),
                  onPressed: () => ref
                      .read(authControllerProvider.notifier)
                      .unlockWithBiometrics(l10n.biometricPrompt),
                ),
                const SizedBox(height: 12),
                TextButton(
                  onPressed: () => ref.read(authControllerProvider.notifier).logout(),
                  child: Text(l10n.usePasswordInstead),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
