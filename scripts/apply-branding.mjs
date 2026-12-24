/**
 * Single-command rebranding utility.
 *
 * Edit `config/branding.json` anytime with the client's final name, Bangla name,
 * primary hex color, domains, and privacy email, then run:
 *   npm run branding:apply
 *
 * Zero external dependencies — updates Flutter ARB/theme/manifest, React admin,
 * Caddyfile, and Privacy Policy consistently in one shot.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const brandingPath = path.join(root, "config", "branding.json");
const b = JSON.parse(fs.readFileSync(brandingPath, "utf8"));

function flutterColor(hex) {
  const clean = String(hex).replace(/^#/, "").toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(clean)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return `Color(0xFF${clean})`;
}

function updateJson(relPath, mutator) {
  const full = path.join(root, relPath);
  const data = JSON.parse(fs.readFileSync(full, "utf8"));
  mutator(data);
  fs.writeFileSync(full, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  console.log(`[branding] Updated ${relPath}`);
}

function replaceFile(relPath, replacer) {
  const full = path.join(root, relPath);
  const prev = fs.readFileSync(full, "utf8");
  const next = replacer(prev);
  if (next !== prev) {
    fs.writeFileSync(full, next, "utf8");
    console.log(`[branding] Updated ${relPath}`);
  } else {
    console.log(`[branding] Unchanged ${relPath}`);
  }
}

// 1. Flutter localization
updateJson("apps/mobile/lib/l10n/app_en.arb", (j) => { j.appTitle = b.appName; });
updateJson("apps/mobile/lib/l10n/app_bn.arb", (j) => { j.appTitle = b.appNameBn; });

// 2. Flutter theme colors
replaceFile("apps/mobile/lib/app/theme.dart", (src) =>
  src
    .replace(/static const brand = Color\(0x[0-9A-Fa-f]{8}\);/, `static const brand = ${flutterColor(b.primaryColorHex)};`)
    .replace(/static const brandDark = Color\(0x[0-9A-Fa-f]{8}\);/, `static const brandDark = ${flutterColor(b.primaryDarkHex)};`),
);

// 3. Android launcher label
replaceFile("apps/mobile/android/app/src/main/AndroidManifest.xml", (src) =>
  src.replace(/android:label="[^"]*"/, `android:label="${b.appName}"`),
);

// 4. React Admin HTML, i18n, CSS
replaceFile("apps/admin/index.html", (src) =>
  src.replace(/<title>.*<\/title>/, `<title>${b.appName} — Admin</title>`),
);
replaceFile("apps/admin/src/i18n.ts", (src) =>
  src
    .replace(/brand: "[^"]*",(\r?\n\s*signIn: "Sign in")/, `brand: "${b.adminTitle}",$1`)
    .replace(/brand: "[^"]*",(\r?\n\s*signIn: "লগ ইন")/, `brand: "${b.adminTitleBn}",$1`),
);
replaceFile("apps/admin/src/styles.css", (src) =>
  src.replace(/--brand:\s*#[0-9A-Fa-f]{6};/, `--brand: ${b.primaryColorHex.toLowerCase()};`),
);

// 5. Caddyfile domains
replaceFile("infra/caddy/Caddyfile", (src) =>
  src
    .replace(/^[^\s{]+\s*\{(\r?\n\s*encode gzip zstd\r?\n\s*reverse_proxy api:3000)/m, `${b.apiDomain} {$1`)
    .replace(/^[^\s{]+\s*\{(\r?\n\s*encode gzip zstd\r?\n\s*root \* \/srv\/admin)/m, `${b.adminDomain} {$1`),
);

// 6. Privacy policy contact email
replaceFile("docs/privacy-policy-en-bn.md", (src) =>
  src
    .replace(/\*\*Contact:\*\* \S+/g, `**Contact:** ${b.privacyEmail}`)
    .replace(/\*\*যোগাযোগ:\*\* \S+/g, `**যোগাযোগ:** ${b.privacyEmail}`),
);

console.log("[branding] Done. If Flutter strings changed, re-run `flutter gen-l10n` inside apps/mobile/.");
