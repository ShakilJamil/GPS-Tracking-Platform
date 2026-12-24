# Privacy Policy & Data-Safety Declaration (Draft — Replace Brand & Contact Details)

## English

**Effective date:** TBD  
**App:** Pathik Track (replace with client brand)  
**Contact:** privacy@example.com

### Data we collect
- **Account info**: Email address, display name, hashed password (Argon2id), optional phone number, optional hashed PIN (for engine cut-off step-up verification).
- **Vehicle & tracker telemetry**: GPS coordinates, speed, heading, ignition status, battery/external voltage, relay state, and timestamps emitted by hardware assigned to your account.
- **Security & audit logs**: IP address, login events, and engine command audit history (who, when, coordinates, speed).

### How we use data
- Display live vehicle location, trip history, geofences, alerts, and reports to authorised account users only.
- Enforce safety checks and maintain an immutable audit log for remote engine cut-off/restore commands.
- We do **not** sell data, run ads, use Google Analytics/Firebase, or send SMS OTPs.

### Account deletion
Users can permanently delete their account inside the app (**Settings → Delete account**, password-confirmed). Personal data (`email`, `name`, `phone`, `PIN`, active tokens) is scrubbed immediately. Anonymized safety/command audit records may be retained as required by law.

### Third-party map tiles
The app loads vector map tiles from **OpenFreeMap** (data `© OpenStreetMap contributors`). Tile requests expose standard HTTP metadata (IP address and requested tile coordinates) to the tile host. The style URL is configurable for self-hosting.

---

## বাংলা (Bangla)

**কার্যকর তারিখ:** নির্ধারিত নয়  
**অ্যাপ:** পথিক ট্র্যাক (ক্লায়েন্টের ব্র্যান্ড নাম বসান)  
**যোগাযোগ:** privacy@example.com

### আমরা যে তথ্য সংগ্রহ করি
- **অ্যাকাউন্ট তথ্য**: ইমেইল, নাম, এনক্রিপ্ট করা পাসওয়ার্ড (Argon2id), ঐচ্ছিক ফোন নম্বর ও ঐচ্ছিক পিন (ইঞ্জিন কাট-অফ যাচাইয়ের জন্য)।
- **গাড়ি ও ট্র্যাকারের তথ্য**: আপনার অ্যাকাউন্টে যুক্ত জিপিএস ডিভাইসের অবস্থান (অক্ষাংশ/দ্রাঘিমাংশ), গতি, দিক, ইগনিশন অবস্থা, ব্যাটারি/ভোল্টেজ, রিলে অবস্থা ও সময়।
- **নিরাপত্তা ও অডিট লগ**: আইপি ঠিকানা, লগ ইন লগ এবং ইঞ্জিন কাট-অফ/রিস্টোর কমান্ডের অপরিবর্তনীয় অডিট রেকর্ড।

### তথ্যের ব্যবহার
- শুধুমাত্র অনুমোদিত ব্যবহারকারীদের জন্য লাইভ ম্যাপ, ট্রিপ ইতিহাস, জিওফেন্স, অ্যালার্ট ও প্রতিবেদন দেখাতে ব্যবহৃত হয়।
- আমরা কোনো তথ্য বিক্রি করি না, বিজ্ঞাপন দেখাই না, বা Firebase/Google Analytics ব্যবহার করি না।

### অ্যাকাউন্ট মুছে ফেলা
অ্যাপের ভেতর থেকেই (**সেটিংস → অ্যাকাউন্ট মুছে ফেলুন**, পাসওয়ার্ড নিশ্চিত করে) যেকোনো সময় অ্যাকাউন্ট স্থায়ীভাবে মুছে ফেলা যাবে। ব্যক্তিগত তথ্য তাৎক্ষণিকভাবে মুছে ফেলা হয়।

---

## Android Data-Safety Declaration Checklist
- **Collected**: Email, Name, User IDs, Approximate/Precise Location (from tracked hardware devices), App Activity (audit logs).
- **Camera permission**: Used solely on-device for QR IMEI scanning; no images leave the device.
- **Biometrics**: Handled by Android Keystore / `BiometricPrompt`; biometric data never leaves the device.
- **Encryption**: All API/WebSocket traffic uses TLS; passwords & PINs hashed with Argon2id.
- **Deletion**: In-app account deletion available (`DELETE /api/v1/account`).
- **Advertising / Tracking**: None.
