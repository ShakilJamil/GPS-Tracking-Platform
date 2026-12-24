import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_bn.dart';
import 'app_localizations_en.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'l10n/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
      : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations? of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations);
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegates.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
    delegate,
    ...GlobalMaterialLocalizations.delegates,
  ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('bn'),
    Locale('en')
  ];

  /// No description provided for @appTitle.
  ///
  /// In en, this message translates to:
  /// **'Pathik Track'**
  String get appTitle;

  /// No description provided for @loginTitle.
  ///
  /// In en, this message translates to:
  /// **'Sign in'**
  String get loginTitle;

  /// No description provided for @emailLabel.
  ///
  /// In en, this message translates to:
  /// **'Email address'**
  String get emailLabel;

  /// No description provided for @passwordLabel.
  ///
  /// In en, this message translates to:
  /// **'Password'**
  String get passwordLabel;

  /// No description provided for @signIn.
  ///
  /// In en, this message translates to:
  /// **'Sign in'**
  String get signIn;

  /// No description provided for @invalidEmail.
  ///
  /// In en, this message translates to:
  /// **'Enter a valid email address'**
  String get invalidEmail;

  /// No description provided for @invalidPassword.
  ///
  /// In en, this message translates to:
  /// **'Enter your password'**
  String get invalidPassword;

  /// No description provided for @biometricPrompt.
  ///
  /// In en, this message translates to:
  /// **'Unlock to view your fleet'**
  String get biometricPrompt;

  /// No description provided for @unlockButton.
  ///
  /// In en, this message translates to:
  /// **'Unlock with biometrics'**
  String get unlockButton;

  /// No description provided for @usePasswordInstead.
  ///
  /// In en, this message translates to:
  /// **'Sign in with password instead'**
  String get usePasswordInstead;

  /// No description provided for @liveMap.
  ///
  /// In en, this message translates to:
  /// **'Live Map'**
  String get liveMap;

  /// No description provided for @history.
  ///
  /// In en, this message translates to:
  /// **'History'**
  String get history;

  /// No description provided for @addDevice.
  ///
  /// In en, this message translates to:
  /// **'Add Device'**
  String get addDevice;

  /// No description provided for @settings.
  ///
  /// In en, this message translates to:
  /// **'Settings'**
  String get settings;

  /// No description provided for @statusAll.
  ///
  /// In en, this message translates to:
  /// **'All'**
  String get statusAll;

  /// No description provided for @statusMoving.
  ///
  /// In en, this message translates to:
  /// **'Moving'**
  String get statusMoving;

  /// No description provided for @statusIdle.
  ///
  /// In en, this message translates to:
  /// **'Idle'**
  String get statusIdle;

  /// No description provided for @statusStopped.
  ///
  /// In en, this message translates to:
  /// **'Stopped'**
  String get statusStopped;

  /// No description provided for @statusOffline.
  ///
  /// In en, this message translates to:
  /// **'Offline'**
  String get statusOffline;

  /// No description provided for @speedUnit.
  ///
  /// In en, this message translates to:
  /// **'km/h'**
  String get speedUnit;

  /// No description provided for @ignitionOn.
  ///
  /// In en, this message translates to:
  /// **'Ignition ON'**
  String get ignitionOn;

  /// No description provided for @ignitionOff.
  ///
  /// In en, this message translates to:
  /// **'Ignition OFF'**
  String get ignitionOff;

  /// No description provided for @ignitionUnknown.
  ///
  /// In en, this message translates to:
  /// **'Ignition N/A'**
  String get ignitionUnknown;

  /// No description provided for @relayOn.
  ///
  /// In en, this message translates to:
  /// **'Engine ON'**
  String get relayOn;

  /// No description provided for @relayCut.
  ///
  /// In en, this message translates to:
  /// **'Engine CUT'**
  String get relayCut;

  /// No description provided for @relayUnknown.
  ///
  /// In en, this message translates to:
  /// **'Relay Unknown'**
  String get relayUnknown;

  /// No description provided for @lastUpdate.
  ///
  /// In en, this message translates to:
  /// **'Last update'**
  String get lastUpdate;

  /// No description provided for @coordinates.
  ///
  /// In en, this message translates to:
  /// **'Coordinates'**
  String get coordinates;

  /// No description provided for @openInMaps.
  ///
  /// In en, this message translates to:
  /// **'Open in maps app'**
  String get openInMaps;

  /// No description provided for @viewHistory.
  ///
  /// In en, this message translates to:
  /// **'Trip history'**
  String get viewHistory;

  /// No description provided for @cutoffPhase4.
  ///
  /// In en, this message translates to:
  /// **'Engine cut-off arrives in Phase 4'**
  String get cutoffPhase4;

  /// No description provided for @noVehicles.
  ///
  /// In en, this message translates to:
  /// **'No vehicles found. Add a tracker by IMEI or QR.'**
  String get noVehicles;

  /// No description provided for @claimTitle.
  ///
  /// In en, this message translates to:
  /// **'Add device by IMEI or QR'**
  String get claimTitle;

  /// No description provided for @imeiLabel.
  ///
  /// In en, this message translates to:
  /// **'15-digit IMEI'**
  String get imeiLabel;

  /// No description provided for @invalidImei.
  ///
  /// In en, this message translates to:
  /// **'Invalid 15-digit IMEI checksum'**
  String get invalidImei;

  /// No description provided for @vehicleNameLabel.
  ///
  /// In en, this message translates to:
  /// **'Vehicle name (optional)'**
  String get vehicleNameLabel;

  /// No description provided for @plateNoLabel.
  ///
  /// In en, this message translates to:
  /// **'Plate number (optional)'**
  String get plateNoLabel;

  /// No description provided for @scanQr.
  ///
  /// In en, this message translates to:
  /// **'Scan QR code'**
  String get scanQr;

  /// No description provided for @claimSubmit.
  ///
  /// In en, this message translates to:
  /// **'Claim device'**
  String get claimSubmit;

  /// No description provided for @deviceClaimed.
  ///
  /// In en, this message translates to:
  /// **'Device claimed successfully'**
  String get deviceClaimed;

  /// No description provided for @tripsTitle.
  ///
  /// In en, this message translates to:
  /// **'Trips & Playback'**
  String get tripsTitle;

  /// No description provided for @noTrips.
  ///
  /// In en, this message translates to:
  /// **'No trips found for this date range'**
  String get noTrips;

  /// No description provided for @distanceKm.
  ///
  /// In en, this message translates to:
  /// **'Distance'**
  String get distanceKm;

  /// No description provided for @maxSpeed.
  ///
  /// In en, this message translates to:
  /// **'Max speed'**
  String get maxSpeed;

  /// No description provided for @idleTime.
  ///
  /// In en, this message translates to:
  /// **'Idle time'**
  String get idleTime;

  /// No description provided for @playback.
  ///
  /// In en, this message translates to:
  /// **'Playback'**
  String get playback;

  /// No description provided for @play.
  ///
  /// In en, this message translates to:
  /// **'Play'**
  String get play;

  /// No description provided for @pause.
  ///
  /// In en, this message translates to:
  /// **'Pause'**
  String get pause;

  /// No description provided for @language.
  ///
  /// In en, this message translates to:
  /// **'Language'**
  String get language;

  /// No description provided for @english.
  ///
  /// In en, this message translates to:
  /// **'English'**
  String get english;

  /// No description provided for @bangla.
  ///
  /// In en, this message translates to:
  /// **'বাংলা'**
  String get bangla;

  /// No description provided for @biometricLock.
  ///
  /// In en, this message translates to:
  /// **'Biometric unlock'**
  String get biometricLock;

  /// No description provided for @deleteAccount.
  ///
  /// In en, this message translates to:
  /// **'Delete account'**
  String get deleteAccount;

  /// No description provided for @deleteAccountConfirm.
  ///
  /// In en, this message translates to:
  /// **'Enter your password to permanently delete your account and scrub personal data.'**
  String get deleteAccountConfirm;

  /// No description provided for @cancel.
  ///
  /// In en, this message translates to:
  /// **'Cancel'**
  String get cancel;

  /// No description provided for @confirmDelete.
  ///
  /// In en, this message translates to:
  /// **'Delete permanently'**
  String get confirmDelete;

  /// No description provided for @logout.
  ///
  /// In en, this message translates to:
  /// **'Sign out'**
  String get logout;

  /// No description provided for @cmdTitle.
  ///
  /// In en, this message translates to:
  /// **'Engine control'**
  String get cmdTitle;

  /// No description provided for @cmdCutoff.
  ///
  /// In en, this message translates to:
  /// **'Cut engine'**
  String get cmdCutoff;

  /// No description provided for @cmdRestore.
  ///
  /// In en, this message translates to:
  /// **'Restore engine'**
  String get cmdRestore;

  /// No description provided for @cmdCutoffWarning.
  ///
  /// In en, this message translates to:
  /// **'Safety warning: cut-off is allowed only when stationary with a fresh GPS fix. Server enforces speed & freshness.'**
  String get cmdCutoffWarning;

  /// No description provided for @cmdQueueIfMoving.
  ///
  /// In en, this message translates to:
  /// **'Queue briefly if moving/stale (re-checks before sending)'**
  String get cmdQueueIfMoving;

  /// No description provided for @cmdMethodPin.
  ///
  /// In en, this message translates to:
  /// **'PIN'**
  String get cmdMethodPin;

  /// No description provided for @cmdConfirmCutoff.
  ///
  /// In en, this message translates to:
  /// **'I confirm cutting engine power for this vehicle'**
  String get cmdConfirmCutoff;

  /// No description provided for @cmdConfirmRestore.
  ///
  /// In en, this message translates to:
  /// **'I confirm restoring engine power for this vehicle'**
  String get cmdConfirmRestore;

  /// No description provided for @cmdBiometricPrompt.
  ///
  /// In en, this message translates to:
  /// **'Confirm identity before sending relay command'**
  String get cmdBiometricPrompt;

  /// No description provided for @cmdStateRequested.
  ///
  /// In en, this message translates to:
  /// **'Requested — checking safety gates'**
  String get cmdStateRequested;

  /// No description provided for @cmdStateQueued.
  ///
  /// In en, this message translates to:
  /// **'Queued — waiting for safe GPS fix'**
  String get cmdStateQueued;

  /// No description provided for @cmdStateSent.
  ///
  /// In en, this message translates to:
  /// **'Sent — waiting for device ACK (not yet confirmed)'**
  String get cmdStateSent;

  /// No description provided for @cmdStateAcked.
  ///
  /// In en, this message translates to:
  /// **'Confirmed by device ACK'**
  String get cmdStateAcked;

  /// No description provided for @cmdStateFailed.
  ///
  /// In en, this message translates to:
  /// **'Command failed / refused'**
  String get cmdStateFailed;

  /// No description provided for @cmdStateExpiredUnknown.
  ///
  /// In en, this message translates to:
  /// **'Expired / outcome unknown — check live status or restore'**
  String get cmdStateExpiredUnknown;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['bn', 'en'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'bn':
      return AppLocalizationsBn();
    case 'en':
      return AppLocalizationsEn();
  }

  throw FlutterError(
      'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
      'an issue with the localizations generation tool. Please file an issue '
      'on GitHub with a reproducible sample app and the gen-l10n configuration '
      'that was used.');
}
