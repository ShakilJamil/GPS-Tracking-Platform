import { useCallback, useEffect, useState } from "react";
import { API_BASE, apiFetch, formatBst, WS_URL } from "./api";
import { STRINGS, type Locale } from "./i18n";
import { LiveMapPanel, type LiveVehicleItem } from "./LiveMapPanel";

type Tab =
  | "map"
  | "tenants"
  | "devices"
  | "subs"
  | "geofences"
  | "alerts"
  | "maintenance"
  | "payments"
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
  const [reminders, setReminders] = useState<Array<Record<string, unknown>>>([]);
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);

  const [newImei, setNewImei] = useState("");
  const [newDeviceProtocol, setNewDeviceProtocol] = useState<"gt06n" | "sim-v1">("gt06n");
  const [newDeviceTenantId, setNewDeviceTenantId] = useState("");
  const [claimImei, setClaimImei] = useState("");
  const [claimVehicleName, setClaimVehicleName] = useState("");
  const [claimPlateNo, setClaimPlateNo] = useState("");
  const [newSimMsisdn, setNewSimMsisdn] = useState("");
  const [newSimCarrier, setNewSimCarrier] = useState("GP");
  const [newTenantName, setNewTenantName] = useState("");
  const [newCustomerType, setNewCustomerType] = useState<"fleet" | "reseller">("fleet");
  const [newOwnerName, setNewOwnerName] = useState("");
  const [newOwnerEmail, setNewOwnerEmail] = useState("");
  const [newOwnerPassword, setNewOwnerPassword] = useState("");
  const [newOwnerPhone, setNewOwnerPhone] = useState("");
  const [newMaxDevices, setNewMaxDevices] = useState("50");
  const [notice, setNotice] = useState<string | null>(null);
  const [newFenceName, setNewFenceName] = useState("");
  const [newFenceRadius, setNewFenceRadius] = useState("500");
  const [drawingPoly, setDrawingPoly] = useState(false);
  const [draftVertices, setDraftVertices] = useState<Array<[number, number]>>([]);
  const [wsConnected, setWsConnected] = useState(false);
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
        const reqs: Array<Promise<unknown>> = [
          apiFetch<Array<Record<string, unknown>>>("/devices", { token }),
          apiFetch<Array<Record<string, unknown>>>("/sims", { token }),
        ];
        if (isAdmin) reqs.push(apiFetch<Array<Record<string, unknown>>>("/admin/tenants", { token }));
        const [d, s, tn] = await Promise.all(reqs);
        setDevices(d as Array<Record<string, unknown>>);
        setSims(s as Array<Record<string, unknown>>);
        if (tn) setTenants(tn as Array<Record<string, unknown>>);
      }
      if (tab === "subs" && isAdmin) setSubs(await apiFetch("/admin/subscriptions", { token }));
      if (tab === "geofences") setGeofences(await apiFetch("/geofences", { token }));
      if (tab === "alerts") setAlerts(await apiFetch("/alerts", { token }));
      if (tab === "maintenance") setReminders(await apiFetch("/maintenance", { token }));
      if (tab === "payments" && isAdmin) setPayments(await apiFetch("/admin/payments", { token }));
      if (tab === "reports") setExportsList(await apiFetch("/reports/exports", { token }));
      if (tab === "audit" && isAdmin) setAuditLogs(await apiFetch("/admin/audit-logs", { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [token, tab, isAdmin]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  // Live WebSocket `/ws/v1` subscription (first-frame JWT auth, never query string)
  useEffect(() => {
    if (!token) return;
    const ws = new WebSocket(WS_URL);
    ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token }));
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type: string; data?: { vehicleId: string; lat: number; lng: number; speedKph: number; status: string; deviceTime: string } };
        if (msg.type === "auth.ok") {
          setWsConnected(true);
          ws.send(JSON.stringify({ type: "subscribe", scope: "fleet" }));
        } else if (msg.type === "position.delta" && msg.data) {
          const d = msg.data;
          setLive((prev) =>
            prev.map((v) =>
              v.vehicleId === d.vehicleId
                ? {
                    ...v,
                    lat: d.lat,
                    lng: d.lng,
                    speedKph: d.speedKph,
                    status: d.status,
                    deviceTime: d.deviceTime,
                    mapLinks: {
                      geoUri: `geo:${d.lat.toFixed(6)},${d.lng.toFixed(6)}?q=${d.lat.toFixed(6)},${d.lng.toFixed(6)}`,
                      osmUrl: `https://www.openstreetmap.org/?mlat=${d.lat.toFixed(6)}&mlon=${d.lng.toFixed(6)}#map=16/${d.lat.toFixed(6)}/${d.lng.toFixed(6)}`,
                    },
                  }
                : v,
            ),
          );
        }
      } catch {
        // ignore malformed WS frame
      }
    };
    ws.onclose = () => setWsConnected(false);
    ws.onerror = () => setWsConnected(false);
    return () => ws.close();
  }, [token]);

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
        {notice && <div className="success-box">{notice}</div>}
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
          <button className={tab === "maintenance" ? "active" : ""} onClick={() => setTab("maintenance")}>Maintenance</button>
          {isAdmin && <button className={tab === "payments" ? "active" : ""} onClick={() => setTab("payments")}>Payments</button>}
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
          <h2>{tab.toUpperCase()} {wsConnected ? "· LIVE" : ""}</h2>
          <button className="btn-secondary" onClick={() => void loadTab()}>{t.refresh}</button>
        </header>
        {error && <div className="error-box">{error}</div>}
        {notice && <div className="success-box">{notice}</div>}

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
            <form
              className="card customer-form"
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setNotice(null);
                try {
                  const res = await apiFetch<{ tenant: { name: string }; owner: { email: string } }>("/admin/customers", {
                    token,
                    method: "POST",
                    body: JSON.stringify({
                      companyName: newTenantName.trim(),
                      type: newCustomerType,
                      maxDevices: Number(newMaxDevices) || 50,
                      locale,
                      ownerName: newOwnerName.trim(),
                      ownerEmail: newOwnerEmail.trim(),
                      ownerPassword: newOwnerPassword,
                      ownerPhone: newOwnerPhone.trim() || null,
                    }),
                  });
                  setNotice(`Created "${res.tenant.name}" — owner login: ${res.owner.email}`);
                  setNewTenantName("");
                  setNewOwnerName("");
                  setNewOwnerEmail("");
                  setNewOwnerPassword("");
                  setNewOwnerPhone("");
                  setNewMaxDevices("50");
                  await loadTab();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
            >
              <h3 style={{ margin: "0 0 8px 0" }}>Create Customer &amp; Login Account</h3>
              <div className="inline-form">
                <input required placeholder="Customer / Fleet name" value={newTenantName} onChange={(e) => setNewTenantName(e.target.value)} />
                {user.role === "super_admin" && (
                  <select value={newCustomerType} onChange={(e) => setNewCustomerType(e.target.value as "fleet" | "reseller")}>
                    <option value="fleet">Customer (fleet)</option>
                    <option value="reseller">Reseller</option>
                  </select>
                )}
                <input type="number" min={1} max={100000} placeholder="Max devices" value={newMaxDevices} onChange={(e) => setNewMaxDevices(e.target.value)} style={{ width: 120 }} />
              </div>
              <div className="inline-form" style={{ marginTop: 8 }}>
                <input required placeholder="Owner full name" value={newOwnerName} onChange={(e) => setNewOwnerName(e.target.value)} />
                <input required type="email" placeholder="Owner email" value={newOwnerEmail} onChange={(e) => setNewOwnerEmail(e.target.value)} />
                <input required minLength={10} type="password" placeholder="Password (min 10 chars)" value={newOwnerPassword} onChange={(e) => setNewOwnerPassword(e.target.value)} />
                <input placeholder="Phone (optional)" value={newOwnerPhone} onChange={(e) => setNewOwnerPhone(e.target.value)} />
                <button type="submit" className="btn-primary">{t.create}</button>
              </div>
            </form>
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
              <form
                className="card customer-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  setNotice(null);
                  try {
                    const created = await apiFetch<{ imei: string; protocol: string }>("/admin/devices", {
                      token,
                      method: "POST",
                      body: JSON.stringify({
                        imei: newImei.trim(),
                        protocol: newDeviceProtocol,
                        tenantId: newDeviceTenantId || null,
                      }),
                    });
                    setNotice(`Imported IMEI ${created.imei} (${created.protocol})${newDeviceTenantId ? " and assigned to customer" : " into stock allowlist"}.`);
                    setNewImei("");
                    setNewDeviceTenantId("");
                    await loadTab();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                <h3 style={{ margin: "0 0 8px 0" }}>Import Tracker IMEI (Allowlist)</h3>
                <div className="inline-form">
                  <input required maxLength={15} placeholder="15-digit IMEI" value={newImei} onChange={(e) => setNewImei(e.target.value)} />
                  <select value={newDeviceProtocol} onChange={(e) => setNewDeviceProtocol(e.target.value as "gt06n" | "sim-v1")}>
                    <option value="gt06n">gt06n (Concox)</option>
                    <option value="sim-v1">sim-v1 (Simulator)</option>
                  </select>
                  <select value={newDeviceTenantId} onChange={(e) => setNewDeviceTenantId(e.target.value)}>
                    <option value="">Stock (unassigned)</option>
                    {tenants.filter((tn) => tn.type === "fleet").map((tn) => (
                      <option key={String(tn.id)} value={String(tn.id)}>{String(tn.name)}</option>
                    ))}
                  </select>
                  <button type="submit" className="btn-primary">Import IMEI</button>
                </div>
              </form>
            )}
            {user.role === "fleet_owner" && (
              <form
                className="card customer-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  setNotice(null);
                  try {
                    const claimed = await apiFetch<{ device: { imei: string }; vehicle: { name: string } | null }>("/devices/claim", {
                      token,
                      method: "POST",
                      body: JSON.stringify({
                        imei: claimImei.trim(),
                        ...(claimVehicleName.trim() ? { vehicleName: claimVehicleName.trim() } : {}),
                        ...(claimPlateNo.trim() ? { plateNo: claimPlateNo.trim() } : {}),
                      }),
                    });
                    setNotice(`Added IMEI ${claimed.device.imei}${claimed.vehicle ? ` as "${claimed.vehicle.name}"` : ""} to your fleet.`);
                    setClaimImei("");
                    setClaimVehicleName("");
                    setClaimPlateNo("");
                    await loadTab();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                <h3 style={{ margin: "0 0 8px 0" }}>Add My Device (Claim by IMEI)</h3>
                <div className="inline-form">
                  <input required maxLength={15} placeholder="15-digit IMEI" value={claimImei} onChange={(e) => setClaimImei(e.target.value)} />
                  <input placeholder="Vehicle name (optional)" value={claimVehicleName} onChange={(e) => setClaimVehicleName(e.target.value)} />
                  <input placeholder="Plate no. (optional)" value={claimPlateNo} onChange={(e) => setClaimPlateNo(e.target.value)} />
                  <button type="submit" className="btn-primary">Add Device</button>
                </div>
                <small style={{ color: "#64748b", display: "block", marginTop: 6 }}>
                  IMEI must first be allowlisted by the admin (Devices &amp; SIMs → Import IMEI).
                </small>
              </form>
            )}
            {isAdmin && (
              <div className="inline-form">
                <input placeholder="SIM MSISDN (+8801...)" value={newSimMsisdn} onChange={(e) => setNewSimMsisdn(e.target.value)} />
                <select value={newSimCarrier} onChange={(e) => setNewSimCarrier(e.target.value)}>
                  <option value="GP">GP</option>
                  <option value="Robi">Robi</option>
                  <option value="BL">BL</option>
                  <option value="Teletalk">Teletalk</option>
                </select>
                <button
                  className="btn-secondary"
                  onClick={async () => {
                    if (!newSimMsisdn.trim()) return;
                    setError(null);
                    setNotice(null);
                    try {
                      await apiFetch("/admin/sims", {
                        token,
                        method: "POST",
                        body: JSON.stringify({ msisdn: newSimMsisdn.trim(), carrier: newSimCarrier }),
                      });
                      setNotice(`Added SIM ${newSimMsisdn.trim()}`);
                      setNewSimMsisdn("");
                      await loadTab();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  Add SIM
                </button>
              </div>
            )}
            <DataTable
              headers={["IMEI", "Protocol", "Status", "Relay", "Speed Limit", "Action"]}
              empty={t.noData}
              rows={devices.map((d) => [
                String(d.imei),
                String(d.protocol),
                String(d.status),
                String(d.relayState),
                `${String(d.cutoffSpeedLimitKph)} km/h`,
                isAdmin ? (
                  <button
                    key={String(d.id)}
                    className="btn-secondary"
                    onClick={async () => {
                      const nextStatus = d.status === "suspended" ? "active" : "suspended";
                      await apiFetch(`/admin/devices/${String(d.id)}`, {
                        token,
                        method: "PATCH",
                        body: JSON.stringify({ status: nextStatus }),
                      });
                      await loadTab();
                    }}
                  >
                    {d.status === "suspended" ? "Activate" : "Suspend"}
                  </button>
                ) : "-",
              ])}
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
                {t.create} (circle)
              </button>
              <button
                className="btn-secondary"
                onClick={() => {
                  setDrawingPoly((v) => !v);
                  if (drawingPoly) setDraftVertices([]);
                }}
              >
                {drawingPoly ? "Cancel polygon" : "Draw polygon"}
              </button>
              {drawingPoly && draftVertices.length >= 3 && (
                <button
                  className="btn-primary"
                  onClick={async () => {
                    if (!newFenceName.trim()) {
                      setError("Enter geofence name first");
                      return;
                    }
                    await apiFetch("/geofences", {
                      token,
                      method: "POST",
                      body: JSON.stringify({
                        name: newFenceName.trim(),
                        shapeType: "polygon",
                        polygon: draftVertices,
                      }),
                    });
                    setNewFenceName("");
                    setDraftVertices([]);
                    setDrawingPoly(false);
                    await loadTab();
                  }}
                >
                  Save polygon ({draftVertices.length} pts)
                </button>
              )}
            </div>
            {drawingPoly && (
              <LiveMapPanel
                vehicles={live}
                attribution={t.attribution}
                drawingPolygon
                draftVertices={draftVertices}
                onAddVertex={(pt) => setDraftVertices((prev) => [...prev, pt])}
              />
            )}
            <DataTable
              headers={["Name", "Shape", "Radius (m)", "Enter", "Exit"]}
              empty={t.noData}
              rows={geofences.map((g) => [String(g.name), String(g.shapeType), String(g.radiusM ?? "-"), g.alertOnEnter ? "Yes" : "No", g.alertOnExit ? "Yes" : "No"])}
            />
          </>
        )}

        {tab === "maintenance" && (
          <DataTable
            headers={["Title", "Category", "Due (BST)", "Overdue", "Status"]}
            empty={t.noData}
            rows={reminders.map((r) => [
              String(r.title),
              String(r.category),
              r.dueDate ? formatBst(String(r.dueDate)) : "-",
              r.overdue ? "YES" : "No",
              r.completedAt ? "Done" : (
                <button
                  key={String(r.id)}
                  className="btn-secondary"
                  onClick={async () => {
                    await apiFetch(`/maintenance/${String(r.id)}/complete`, { token, method: "POST" });
                    await loadTab();
                  }}
                >
                  Complete
                </button>
              ),
            ])}
          />
        )}

        {tab === "payments" && isAdmin && (
          <>
            <p style={{ fontSize: 13, color: "#64748b", margin: 0 }}>
              Manual payment ledger (cash / bank / verified MFS reference). Live bKash/Nagad checkout awaits merchant credentials &amp; API docs.
            </p>
            <DataTable
              headers={["Tenant ID", "Provider", "Ref", "Amount (BDT)", "Status", "Time (BST)"]}
              empty={t.noData}
              rows={payments.map((p) => [
                String(p.tenantId),
                String(p.provider),
                String(p.externalRef ?? "-"),
                String(p.amountBdt),
                String(p.status),
                formatBst(String(p.createdAt)),
              ])}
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
