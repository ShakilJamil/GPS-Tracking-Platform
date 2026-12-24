import { useCallback, useEffect, useState } from "react";
import { API_BASE, apiFetch, formatBst } from "./api";
import { STRINGS, type Locale } from "./i18n";
import { LiveMapPanel, type LiveVehicleItem } from "./LiveMapPanel";

type Tab =
  | "map"
  | "tenants"
  | "devices"
  | "sims"
  | "subs"
  | "geofences"
  | "alerts"
  | "reports"
  | "audit";

interface AuthUser {
  id: string;
  tenantId: string;
  role: string;
  name: string;
  email: string;
}

export function App() {
  const [locale, setLocale] = useState<Locale>("en");
  const t = STRINGS[locale];
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("map");

  const [live, setLive] = useState<LiveVehicleItem[]>([]);
  const [tenants, setTenants] = useState<Array<Record<string, unknown>>>([]);
  const [devices, setDevices] = useState<Array<Record<string, unknown>>>([]);
  const [sims, setSims] = useState<Array<Record<string, unknown>>>([]);
  const [subs, setSubs] = useState<Array<Record<string, unknown>>>([]);
  const [geofences, setGeofences] = useState<Array<Record<string, unknown>>>([]);
  const [alerts, setAlerts] = useState<Array<Record<string, unknown>>>([]);
  const [exportsList, setExportsList] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);

  const [newImei, setNewImei] = useState("");
  const [newTenantName, setNewTenantName] = useState("");
  const [newFenceName, setNewFenceName] = useState("");
  const [newFenceRadius, setNewFenceRadius] = useState("500");
  const [reportType, setReportType] = useState<"trips" | "mileage" | "idle" | "alerts">("trips");
  const [reportFormat, setReportFormat] = useState<"xlsx" | "pdf">("xlsx");

  const isAdmin = user?.role === "super_admin" || user?.role === "reseller";

  const loadTab = useCallback(async () => {
    if (!token) return;
    setError(null);
    try {
      if (tab === "map") setLive(await apiFetch("/vehicles/live", { token }));
      if (tab === "tenants" && isAdmin) setTenants(await apiFetch("/admin/tenants", { token }));
      if (tab === "devices") {
        const [d, s] = await Promise.all([
          apiFetch<Array<Record<string, unknown>>>("/devices", { token }),
          apiFetch<Array<Record<string, unknown>>>("/sims", { token }),
        ]);
        setDevices(d);
        setSims(s);
      }
      if (tab === "subs" && isAdmin) setSubs(await apiFetch("/admin/subscriptions", { token }));
      if (tab === "geofences") setGeofences(await apiFetch("/geofences", { token }));
      if (tab === "alerts") setAlerts(await apiFetch("/alerts", { token }));
      if (tab === "reports") setExportsList(await apiFetch("/reports/exports", { token }));
      if (tab === "audit" && isAdmin) setAuditLogs(await apiFetch("/admin/audit-logs", { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [token, tab, isAdmin]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ accessToken: string; user: AuthUser }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setToken(res.accessToken);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (!token || !user) {
    return (
      <div className="login-page">
        <form className="card login-card" onSubmit={handleLogin}>
          <div className="row-between">
            <h1>{t.brand}</h1>
            <button type="button" className="btn-ghost" onClick={() => setLocale(locale === "en" ? "bn" : "en")}>
              {locale === "en" ? "বাংলা" : "English"}
            </button>
          </div>
          {error && <div className="error-box">{error}</div>}
          <label>{t.email}</label>
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
          <label>{t.password}</label>
          <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" required />
          <button type="submit" className="btn-primary">{t.signIn}</button>
        </form>
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">{t.brand}</div>
        <div className="user-chip">{user.email}<br /><small>{user.role}</small></div>
        <nav>
          <button className={tab === "map" ? "active" : ""} onClick={() => setTab("map")}>{t.tabMap}</button>
          {isAdmin && <button className={tab === "tenants" ? "active" : ""} onClick={() => setTab("tenants")}>{t.tabTenants}</button>}
          <button className={tab === "devices" ? "active" : ""} onClick={() => setTab("devices")}>{t.tabDevices}</button>
          {isAdmin && <button className={tab === "subs" ? "active" : ""} onClick={() => setTab("subs")}>{t.tabSubs}</button>}
          <button className={tab === "geofences" ? "active" : ""} onClick={() => setTab("geofences")}>{t.tabGeofences}</button>
          <button className={tab === "alerts" ? "active" : ""} onClick={() => setTab("alerts")}>{t.tabAlerts}</button>
          <button className={tab === "reports" ? "active" : ""} onClick={() => setTab("reports")}>{t.tabReports}</button>
          {isAdmin && <button className={tab === "audit" ? "active" : ""} onClick={() => setTab("audit")}>{t.tabAudit}</button>}
        </nav>
        <div className="sidebar-footer">
          <button className="btn-ghost" onClick={() => setLocale(locale === "en" ? "bn" : "en")}>
            {locale === "en" ? "বাংলা" : "English"}
          </button>
          <button className="btn-ghost" onClick={() => { setToken(null); setUser(null); }}>{t.logout}</button>
        </div>
      </aside>

      <main className="content">
        <header className="topbar">
          <h2>{tab.toUpperCase()}</h2>
          <button className="btn-secondary" onClick={() => void loadTab()}>{t.refresh}</button>
        </header>
        {error && <div className="error-box">{error}</div>}

        {tab === "map" && (
          <>
            <LiveMapPanel vehicles={live} attribution={t.attribution} />
            <DataTable
              headers={["Vehicle", "Status", "Speed", "Coordinates", "Last Update (BST)", "Map"]}
              empty={t.noData}
              rows={live.map((v) => [
                v.plateNo ? `${v.name} · ${v.plateNo}` : v.name,
                v.status,
                `${v.speedKph.toFixed(0)} km/h`,
                `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}`,
                formatBst(v.deviceTime),
                <a key={v.vehicleId} href={v.mapLinks.osmUrl} target="_blank" rel="noreferrer">{t.openOsm}</a>,
              ])}
            />
          </>
        )}

        {tab === "tenants" && isAdmin && (
          <>
            <div className="inline-form">
              <input placeholder="Fleet name" value={newTenantName} onChange={(e) => setNewTenantName(e.target.value)} />
              <button
                className="btn-primary"
                onClick={async () => {
                  if (!newTenantName.trim()) return;
                  await apiFetch("/admin/tenants", {
                    token,
                    method: "POST",
                    body: JSON.stringify({ name: newTenantName, type: "fleet" }),
                  });
                  setNewTenantName("");
                  await loadTab();
                }}
              >
                {t.create}
              </button>
            </div>
            <DataTable
              headers={["Name", "Type", "Status", "Max Devices", "Locale"]}
              empty={t.noData}
              rows={tenants.map((x) => [String(x.name), String(x.type), String(x.status), String(x.maxDevices), String(x.locale)])}
            />
          </>
        )}

        {tab === "devices" && (
          <>
            {isAdmin && (
              <div className="inline-form">
                <input placeholder="15-digit IMEI" value={newImei} onChange={(e) => setNewImei(e.target.value)} />
                <button
                  className="btn-primary"
                  onClick={async () => {
                    await apiFetch("/admin/devices", {
                      token,
                      method: "POST",
                      body: JSON.stringify({ imei: newImei.trim(), protocol: "sim-v1" }),
                    });
                    setNewImei("");
                    await loadTab();
                  }}
                >
                  Import IMEI
                </button>
              </div>
            )}
            <DataTable
              headers={["IMEI", "Protocol", "Status", "Relay", "Speed Limit"]}
              empty={t.noData}
              rows={devices.map((d) => [String(d.imei), String(d.protocol), String(d.status), String(d.relayState), `${String(d.cutoffSpeedLimitKph)} km/h`])}
            />
            <h3>SIM Inventory</h3>
            <DataTable
              headers={["MSISDN", "Carrier", "Status", "Plan Expiry"]}
              empty={t.noData}
              rows={sims.map((s) => [String(s.msisdn), String(s.carrier), String(s.status), s.planExpiry ? formatBst(String(s.planExpiry)) : "-"])}
            />
          </>
        )}

        {tab === "subs" && isAdmin && (
          <DataTable
            headers={["Tenant ID", "Plan", "Status", "Starts (BST)", "Expires (BST)"]}
            empty={t.noData}
            rows={subs.map((s) => [String(s.tenantId), String(s.planCode), String(s.status), formatBst(String(s.startsAt)), formatBst(String(s.expiresAt))])}
          />
        )}

        {tab === "geofences" && (
          <>
            <div className="inline-form">
              <input placeholder="Geofence name" value={newFenceName} onChange={(e) => setNewFenceName(e.target.value)} />
              <input placeholder="Radius (m)" value={newFenceRadius} onChange={(e) => setNewFenceRadius(e.target.value)} style={{ width: 120 }} />
              <button
                className="btn-primary"
                onClick={async () => {
                  if (!newFenceName.trim()) return;
                  await apiFetch("/geofences", {
                    token,
                    method: "POST",
                    body: JSON.stringify({
                      name: newFenceName,
                      shapeType: "circle",
                      centerLat: 23.8103,
                      centerLng: 90.4125,
                      radiusM: Number(newFenceRadius) || 500,
                    }),
                  });
                  setNewFenceName("");
                  await loadTab();
                }}
              >
                {t.create} (Dhaka circle)
              </button>
            </div>
            <DataTable
              headers={["Name", "Shape", "Radius (m)", "Enter", "Exit"]}
              empty={t.noData}
              rows={geofences.map((g) => [String(g.name), String(g.shapeType), String(g.radiusM ?? "-"), g.alertOnEnter ? "Yes" : "No", g.alertOnExit ? "Yes" : "No"])}
            />
          </>
        )}

        {tab === "alerts" && (
          <DataTable
            headers={["Time (BST)", "Type", "Severity", "Speed", "Action"]}
            empty={t.noData}
            rows={alerts.map((a) => [
              formatBst(String(a.deviceTime)),
              String(a.type),
              String(a.severity),
              a.speedKph !== null ? `${String(a.speedKph)} km/h` : "-",
              a.acknowledgedAt ? "Acked" : (
                <button
                  key={String(a.id)}
                  className="btn-secondary"
                  onClick={async () => {
                    await apiFetch(`/alerts/${String(a.id)}/ack`, { token, method: "POST" });
                    await loadTab();
                  }}
                >
                  {t.ack}
                </button>
              ),
            ])}
          />
        )}

        {tab === "reports" && (
          <>
            <div className="inline-form">
              <select value={reportType} onChange={(e) => setReportType(e.target.value as typeof reportType)}>
                <option value="trips">Trips</option>
                <option value="mileage">Mileage</option>
                <option value="idle">Idle</option>
                <option value="alerts">Alerts</option>
              </select>
              <select value={reportFormat} onChange={(e) => setReportFormat(e.target.value as typeof reportFormat)}>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="pdf">Bangla HTML/PDF</option>
              </select>
              <button
                className="btn-primary"
                onClick={async () => {
                  const now = new Date();
                  const from = new Date(now.getTime() - 7 * 86_400_000);
                  await apiFetch("/reports/exports", {
                    token,
                    method: "POST",
                    body: JSON.stringify({ reportType, format: reportFormat, locale, from: from.toISOString(), to: now.toISOString() }),
                  });
                  await loadTab();
                }}
              >
                {t.create}
              </button>
            </div>
            <DataTable
              headers={["Type", "Format", "Locale", "Status", "Created (BST)", "File"]}
              empty={t.noData}
              rows={exportsList.map((e) => [
                String(e.reportType),
                String(e.format),
                String(e.locale),
                String(e.status),
                formatBst(String(e.createdAt)),
                e.status === "ready" ? (
                  <button
                    key={String(e.id)}
                    className="btn-ghost"
                    onClick={async () => {
                      const res = await fetch(`${API_BASE}/reports/exports/${String(e.id)}/download`, {
                        headers: { authorization: `Bearer ${token}` },
                      });
                      if (!res.ok) {
                        setError(`Download failed: HTTP ${res.status}`);
                        return;
                      }
                      const blob = await res.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = String(e.fileName ?? `report.${String(e.format)}`);
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    {t.download}
                  </button>
                ) : "-",
              ])}
            />
          </>
        )}

        {tab === "audit" && isAdmin && (
          <DataTable
            headers={["Time (BST)", "Action", "Target", "Actor"]}
            empty={t.noData}
            rows={auditLogs.map((l) => [formatBst(String(l.createdAt)), String(l.action), `${String(l.targetType)}:${String(l.targetId).slice(0, 8)}`, String(l.actorId ?? "system")])}
          />
        )}
      </main>
    </div>
  );
}

function DataTable({
  headers,
  rows,
  empty,
}: {
  headers: string[];
  rows: Array<Array<React.ReactNode>>;
  empty: string;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={headers.length} className="empty">{empty}</td></tr>
          ) : (
            rows.map((cells, i) => (
              <tr key={i}>{cells.map((c, j) => <td key={j}>{c}</td>)}</tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
