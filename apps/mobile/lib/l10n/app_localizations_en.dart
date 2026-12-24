// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appTitle => 'Pathik Track';

  @override
  String get loginTitle => 'Sign in';

  @override
  String get emailLabel => 'Email address';

  @override
  String get passwordLabel => 'Password';

  @override
  String get signIn => 'Sign in';

  @override
  String get invalidEmail => 'Enter a valid email address';

  @override
  String get invalidPassword => 'Enter your password';

  @override
  String get biometricPrompt => 'Unlock to view your fleet';

  @override
  String get unlockButton => 'Unlock with biometrics';

  @override
  String get usePasswordInstead => 'Sign in with password instead';

  @override
  String get liveMap => 'Live Map';

  @override
  String get history => 'History';

  @override
  String get addDevice => 'Add Device';

  @override
  String get settings => 'Settings';

  @override
  String get statusAll => 'All';

  @override
  String get statusMoving => 'Moving';

  @override
  String get statusIdle => 'Idle';

  @override
  String get statusStopped => 'Stopped';

  @override
  String get statusOffline => 'Offline';

  @override
  String get speedUnit => 'km/h';

  @override
  String get ignitionOn => 'Ignition ON';

  @override
  String get ignitionOff => 'Ignition OFF';

  @override
  String get ignitionUnknown => 'Ignition N/A';

  @override
  String get relayOn => 'Engine ON';

  @override
  String get relayCut => 'Engine CUT';

  @override
  String get relayUnknown => 'Relay Unknown';

  @override
  String get lastUpdate => 'Last update';

  @override
  String get coordinates => 'Coordinates';

  @override
  String get openInMaps => 'Open in maps app';

  @override
  String get viewHistory => 'Trip history';

  @override
  String get cutoffPhase4 => 'Engine cut-off arrives in Phase 4';

  @override
  String get noVehicles => 'No vehicles found. Add a tracker by IMEI or QR.';

  @override
  String get claimTitle => 'Add device by IMEI or QR';

  @override
  String get imeiLabel => '15-digit IMEI';

  @override
  String get invalidImei => 'Invalid 15-digit IMEI checksum';

  @override
  String get vehicleNameLabel => 'Vehicle name (optional)';

  @override
  String get plateNoLabel => 'Plate number (optional)';

  @override
  String get scanQr => 'Scan QR code';

  @override
  String get claimSubmit => 'Claim device';

  @override
  String get deviceClaimed => 'Device claimed successfully';

  @override
  String get tripsTitle => 'Trips & Playback';

  @override
  String get noTrips => 'No trips found for this date range';

  @override
  String get distanceKm => 'Distance';

  @override
  String get maxSpeed => 'Max speed';

  @override
  String get idleTime => 'Idle time';

  @override
  String get playback => 'Playback';

  @override
  String get play => 'Play';

  @override
  String get pause => 'Pause';

  @override
  String get language => 'Language';

  @override
  String get english => 'English';

  @override
  String get bangla => 'বাংলা';

  @override
  String get biometricLock => 'Biometric unlock';

  @override
  String get deleteAccount => 'Delete account';

  @override
  String get deleteAccountConfirm =>
      'Enter your password to permanently delete your account and scrub personal data.';

  @override
  String get cancel => 'Cancel';

  @override
  String get confirmDelete => 'Delete permanently';

  @override
  String get logout => 'Sign out';

  @override
  String get cmdTitle => 'Engine control';

  @override
  String get cmdCutoff => 'Cut engine';

  @override
  String get cmdRestore => 'Restore engine';

  @override
  String get cmdCutoffWarning =>
      'Safety warning: cut-off is allowed only when stationary with a fresh GPS fix. Server enforces speed & freshness.';

  @override
  String get cmdQueueIfMoving =>
      'Queue briefly if moving/stale (re-checks before sending)';

  @override
  String get cmdMethodPin => 'PIN';

  @override
  String get cmdConfirmCutoff =>
      'I confirm cutting engine power for this vehicle';

  @override
  String get cmdConfirmRestore =>
      'I confirm restoring engine power for this vehicle';

  @override
  String get cmdBiometricPrompt =>
      'Confirm identity before sending relay command';

  @override
  String get cmdStateRequested => 'Requested — checking safety gates';

  @override
  String get cmdStateQueued => 'Queued — waiting for safe GPS fix';

  @override
  String get cmdStateSent =>
      'Sent — waiting for device ACK (not yet confirmed)';

  @override
  String get cmdStateAcked => 'Confirmed by device ACK';

  @override
  String get cmdStateFailed => 'Command failed / refused';

  @override
  String get cmdStateExpiredUnknown =>
      'Expired / outcome unknown — check live status or restore';
}
