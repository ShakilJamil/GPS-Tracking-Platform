# Free Go-Live Playbook (No Paid Domain, No Paid APIs)

Everything is pre-built so once you hand over the details in **Section 4**, deployment takes ~10 minutes.

## 1. Where Does the Database Go?
- Inside your **Linux server** in a persistent Docker volume named **`pgdata`** (`PostgreSQL 16 + PostGIS + TimescaleDB`).
- Port `5432` stays **private** (never exposed to the internet).
- If a user loses their phone **or** a tracker is stolen, all data remains safely in `pgdata`.

## 2. Where Do Backups Go (Free Off-Host Options)?
Never keep backups *only* on the same disk as the database. Use `infra/backup/offsite-backup.sh` with free open-source **`rclone`** + AES-256 **`gpg`** encryption:

| Free Option | Storage | Notes |
|---|---|---|
| **Google Drive** (via `rclone`) | 15 GB free | Encrypted `.dump.gpg` — Google cannot read DB contents |
| **MEGA** (via `rclone`) | 20 GB free | Free account, zero card |
| **Your home PC / NAS / Raspberry Pi** (via `rclone` SFTP) | Your disk size | Stays physically inside Bangladesh |
| **Local disk only** (temporary pilot) | Server disk | Not safe if the VPS dies — add off-host ASAP |

Daily cron example (`crontab -e` on the server):
```cron
0 2 * * * BACKUP_PASSPHRASE='...' RCLONE_REMOTE='gdrive:gps-backups' DATABASE_URL='postgres://...' /opt/gps/infra/backup/offsite-backup.sh >> /var/log/gps-backup.log 2>&1
```

## 3. Free Domain + Free HTTPS (No Domain Purchase Needed)
- Create a free **DuckDNS** subdomain (`https://www.duckdns.org`, zero cost, zero card), e.g.:
  - `myfleet-api.duckdns.org` → your server IP
  - `myfleet-admin.duckdns.org` → your server IP
- **Caddy** (`infra/caddy/Caddyfile`) automatically obtains and renews **free Let's Encrypt HTTPS certificates** for those subdomains.
- *(Note: GT06N trackers connect directly to your server's **IP:5023** over raw TCP — trackers do not need HTTPS.)*

## 4. What To Send Me When You're Ready To Go Live
Just paste back:
1. **Server**: Linux VPS IP (Ubuntu 22.04/24.04 recommended) + confirm Docker installed (note BTRC VTS location rules for Bangladesh).
2. **Free subdomain**: your DuckDNS name (or custom domain if you buy one later).
3. **Branding**: English name, Bangla name, primary hex color, privacy email (`config/branding.json`).
4. **Admin login**: your real `super_admin` email (we'll generate strong secrets directly on the server — never paste passwords in chat if you prefer setting them in `.env.production` yourself).
5. **GT06N test check**: first raw packet hex log from your physical device + whether cut-off is `DYD,000000#` or `RELAY,1#` + NC relay check.
6. **Backup destination**: `gdrive`, `mega`, `sftp`, or local path.

## 5. Exact Go-Live Commands (on the Linux server)
```bash
git clone https://github.com/ShakilJamil/GPS-Tracking-Platform.git /opt/gps
cd /opt/gps
cp infra/env.production.example .env.production
nano .env.production          # fill secrets & domain
npm run branding:apply        # if config/branding.json updated
bash infra/scripts/go-live.sh .env.production
```
Then open only firewall ports **`80`**, **`443`**, and **`5023/tcp`** (keep `5432`, `6379`, and `9101` blocked!).
