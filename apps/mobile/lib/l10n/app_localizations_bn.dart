// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Bengali Bangla (`bn`).
class AppLocalizationsBn extends AppLocalizations {
  AppLocalizationsBn([String locale = 'bn']) : super(locale);

  @override
  String get appTitle => 'পথিক ট্র্যাক';

  @override
  String get loginTitle => 'লগ ইন করুন';

  @override
  String get emailLabel => 'ইমেইল ঠিকানা';

  @override
  String get passwordLabel => 'পাসওয়ার্ড';

  @override
  String get signIn => 'লগ ইন';

  @override
  String get invalidEmail => 'সঠিক ইমেইল ঠিকানা দিন';

  @override
  String get invalidPassword => 'আপনার পাসওয়ার্ড দিন';

  @override
  String get biometricPrompt => 'ফ্লিট দেখতে আনলক করুন';

  @override
  String get unlockButton => 'বায়োমেট্রিক দিয়ে আনলক করুন';

  @override
  String get usePasswordInstead => 'পাসওয়ার্ড দিয়ে লগ ইন করুন';

  @override
  String get liveMap => 'লাইভ ম্যাপ';

  @override
  String get history => 'ইতিহাস';

  @override
  String get addDevice => 'ডিভাইস যোগ করুন';

  @override
  String get settings => 'সেটিংস';

  @override
  String get statusAll => 'সব';

  @override
  String get statusMoving => 'চলমান';

  @override
  String get statusIdle => 'আইডল';

  @override
  String get statusStopped => 'থামা';

  @override
  String get statusOffline => 'অফলাইন';

  @override
  String get speedUnit => 'কিমি/ঘণ্টা';

  @override
  String get ignitionOn => 'ইগনিশন চালু';

  @override
  String get ignitionOff => 'ইগনিশন বন্ধ';

  @override
  String get ignitionUnknown => 'ইগনিশন অজানা';

  @override
  String get relayOn => 'ইঞ্জিন চালু';

  @override
  String get relayCut => 'ইঞ্জিন বন্ধ (কাট)';

  @override
  String get relayUnknown => 'রিলে অজানা';

  @override
  String get lastUpdate => 'সর্বশেষ আপডেট';

  @override
  String get coordinates => 'অবস্থান (স্থানাঙ্ক)';

  @override
  String get openInMaps => 'ম্যাপ অ্যাপে খুলুন';

  @override
  String get viewHistory => 'ট্রিপ ইতিহাস';

  @override
  String get cutoffPhase4 => 'ইঞ্জিন কাট-অফ ফেজ ৪-এ যুক্ত হবে';

  @override
  String get noVehicles =>
      'কোনো গাড়ি পাওয়া যায়নি। IMEI বা QR দিয়ে ট্র্যাকার যোগ করুন।';

  @override
  String get claimTitle => 'IMEI বা QR দিয়ে ডিভাইস যোগ করুন';

  @override
  String get imeiLabel => '১৫-সংখ্যার IMEI';

  @override
  String get invalidImei => 'সঠিক ১৫-সংখ্যার IMEI নয়';

  @override
  String get vehicleNameLabel => 'গাড়ির নাম (ঐচ্ছিক)';

  @override
  String get plateNoLabel => 'নম্বর প্লেট (ঐচ্ছিক)';

  @override
  String get scanQr => 'QR কোড স্ক্যান করুন';

  @override
  String get claimSubmit => 'ডিভাইস যোগ করুন';

  @override
  String get deviceClaimed => 'ডিভাইস সফলভাবে যোগ হয়েছে';

  @override
  String get tripsTitle => 'ট্রিপ ও প্লেব্যাক';

  @override
  String get noTrips => 'এই তারিখে কোনো ট্রিপ পাওয়া যায়নি';

  @override
  String get distanceKm => 'দূরত্ব';

  @override
  String get maxSpeed => 'সর্বোচ্চ গতি';

  @override
  String get idleTime => 'আইডল সময়';

  @override
  String get playback => 'প্লেব্যাক';

  @override
  String get play => 'চালান';

  @override
  String get pause => 'থামান';

  @override
  String get language => 'ভাষা';

  @override
  String get english => 'English';

  @override
  String get bangla => 'বাংলা';

  @override
  String get biometricLock => 'বায়োমেট্রিক আনলক';

  @override
  String get deleteAccount => 'অ্যাকাউন্ট মুছে ফেলুন';

  @override
  String get deleteAccountConfirm =>
      'আপনার অ্যাকাউন্ট স্থায়ীভাবে মুছে ফেলতে পাসওয়ার্ড নিশ্চিত করুন।';

  @override
  String get cancel => 'বাতিল';

  @override
  String get confirmDelete => 'স্থায়ীভাবে মুছুন';

  @override
  String get logout => 'লগ আউট';

  @override
  String get cmdTitle => 'ইঞ্জিন নিয়ন্ত্রণ';

  @override
  String get cmdCutoff => 'ইঞ্জিন বন্ধ (কাট)';

  @override
  String get cmdRestore => 'ইঞ্জিন চালু করুন';

  @override
  String get cmdCutoffWarning =>
      'সতর্কতা: কেবল গাড়ি স্থির ও তাজা GPS সিগন্যাল থাকলেই কাট-অফ অনুমোদিত। সার্ভার গতি ও সিগন্যাল যাচাই করে।';

  @override
  String get cmdQueueIfMoving =>
      'গাড়ি চলমান থাকলে অল্প সময়ের জন্য কিউ করুন (পাঠানোর আগে আবার যাচাই হবে)';

  @override
  String get cmdMethodPin => 'পিন (PIN)';

  @override
  String get cmdConfirmCutoff =>
      'আমি এই গাড়ির ইঞ্জিন বন্ধ করার বিষয়টি নিশ্চিত করছি';

  @override
  String get cmdConfirmRestore =>
      'আমি এই গাড়ির ইঞ্জিন পুনরায় চালু করার বিষয়টি নিশ্চিত করছি';

  @override
  String get cmdBiometricPrompt =>
      'রিলে কমান্ড পাঠানোর আগে পরিচয় নিশ্চিত করুন';

  @override
  String get cmdStateRequested => 'অনুরোধ করা হয়েছে — নিরাপত্তা যাচাই চলছে';

  @override
  String get cmdStateQueued => 'কিউতে আছে — নিরাপদ GPS সিগন্যালের অপেক্ষায়';

  @override
  String get cmdStateSent =>
      'পাঠানো হয়েছে — ডিভাইস ACK-এর অপেক্ষায় (এখনো নিশ্চিত নয়)';

  @override
  String get cmdStateAcked => 'ডিভাইস ACK দ্বারা নিশ্চিত';

  @override
  String get cmdStateFailed => 'কমান্ড ব্যর্থ বা প্রত্যাখ্যাত';

  @override
  String get cmdStateExpiredUnknown =>
      'মেয়াদোত্তীর্ণ / ফলাফল অজানা — লাইভ অবস্থা দেখুন বা রিস্টোর করুন';
}
