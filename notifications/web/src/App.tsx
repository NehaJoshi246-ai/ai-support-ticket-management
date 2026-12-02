import { useCallback, useMemo, useState } from "react";
import { emailAdapter, pushAdapter, smsAdapter } from "@core/channels/stub-adapters.js";
import { NotificationOrchestrator } from "@core/orchestrator.js";
import type { UserNotificationPreferences } from "@core/preferences.js";
import { InMemoryStore } from "@core/store/memory-store.js";
import type { Channel, NotificationCategory } from "@core/types.js";
import { NotificationPriority } from "@core/types.js";
import type { DispatchResult } from "@core/orchestrator.js";

function defaultPrefs(): UserNotificationPreferences {
  return {
    userId: "user-demo",
    timezone: "Asia/Kolkata",
    marketingOptIn: false,
    allowPromotional: true,
    quietHours: { start: "22:00", end: "07:00" },
    channels: {
      email: { enabled: true, destination: "user@example.com" },
      sms: {
        enabled: true,
        destination: "+919000000000",
        allowedCategories: ["security", "transactional"],
      },
      push: { enabled: true, destination: "device-token-demo" },
    },
  };
}

export function App() {
  const [prefs, setPrefs] = useState(defaultPrefs);
  const [title, setTitle] = useState("New sign-in detected");
  const [body, setBody] = useState("Your account was accessed from a new device.");
  const [category, setCategory] = useState<NotificationCategory>("security");
  const [priority, setPriority] = useState<NotificationPriority>(NotificationPriority.CRITICAL);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<DispatchResult[]>([]);

  const store = useMemo(() => new InMemoryStore(), []);
  const orchestrator = useMemo(
    () =>
      new NotificationOrchestrator(
        new Map([
          ["email", emailAdapter],
          ["sms", smsAdapter],
          ["push", pushAdapter],
        ]),
        store,
      ),
    [store],
  );

  const attempts = store.attempts.slice().reverse();

  const updateChannel = (ch: Channel, patch: Partial<UserNotificationPreferences["channels"][Channel]>) => {
    setPrefs((p) => ({
      ...p,
      channels: { ...p.channels, [ch]: { ...p.channels[ch], ...patch } },
    }));
  };

  const send = useCallback(async () => {
    setBusy(true);
    try {
      const id = `ntf-${crypto.randomUUID().slice(0, 8)}`;
      const result = await orchestrator.dispatch(
        {
          id,
          userId: prefs.userId,
          category,
          priority,
          idempotencyKey: `${category}:${Date.now()}`,
          createdAt: new Date(),
          payload: { title, body, actionUrl: "https://app.example.com/security" },
          forceChannels: priority >= NotificationPriority.HIGH ? (["sms"] as Channel[]) : undefined,
        },
        prefs,
      );
      setLog((prev) => [result, ...prev].slice(0, 8));
    } finally {
      setBusy(false);
    }
  }, [body, category, orchestrator, prefs, priority, title]);

  return (
    <div className="layout">
      <header>
        <h1>
          Multi-Channel Notifications
          <span className="badge">Sample data</span>
        </h1>
        <p>Email, SMS, and push with preferences, retries, and priority — runs in your browser with stub providers.</p>
      </header>

      <div className="grid two">
        <section className="card">
          <h2>Send notification</h2>
          <label>
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label>
            Body
            <textarea value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="grid two">
            <label>
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value as NotificationCategory)}>
                <option value="transactional">Transactional</option>
                <option value="security">Security</option>
                <option value="account">Account</option>
                <option value="marketing">Marketing</option>
                <option value="system">System</option>
              </select>
            </label>
            <label>
              Priority
              <select
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) as NotificationPriority)}
              >
                <option value={NotificationPriority.LOW}>Low</option>
                <option value={NotificationPriority.NORMAL}>Normal</option>
                <option value={NotificationPriority.HIGH}>High</option>
                <option value={NotificationPriority.CRITICAL}>Critical</option>
              </select>
            </label>
          </div>
          <button type="button" onClick={() => void send()} disabled={busy}>
            {busy ? "Dispatching…" : "Dispatch"}
          </button>
        </section>

        <section className="card">
          <h2>User preferences</h2>
          {(["email", "sms", "push"] as Channel[]).map((ch) => (
            <ChannelPrefs key={ch} ch={ch} prefs={prefs} onChange={updateChannel} />
          ))}
          <label className="toggle">
            <input
              type="checkbox"
              checked={prefs.marketingOptIn}
              onChange={(e) => setPrefs((p) => ({ ...p, marketingOptIn: e.target.checked }))}
            />
            Marketing opt-in
          </label>
          <p style={{ fontSize: "0.8rem", color: "var(--muted)", margin: "0.5rem 0 0" }}>
            Quiet hours 22:00–07:00 ({prefs.timezone}). Critical priority bypasses quiet hours.
          </p>
        </section>
      </div>

      <section className="card" style={{ marginTop: "1rem" }}>
        <h2>Delivery attempts</h2>
        {attempts.length === 0 ? (
          <p style={{ color: "var(--muted)", margin: 0 }}>No deliveries yet. Send a test notification.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Channel</th>
                <th>Status</th>
                <th>Attempt</th>
                <th>Destination</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {attempts.map((a) => (
                <tr key={a.id}>
                  <td>{a.channel}</td>
                  <td className={`status ${a.status}`}>{a.status}</td>
                  <td>{a.attemptNumber}</td>
                  <td>{a.destination ?? "—"}</td>
                  <td>{a.errorMessage ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {log.length > 0 && (
        <section className="card" style={{ marginTop: "1rem" }}>
          <h2>Recent dispatches</h2>
          <ul style={{ margin: 0, paddingLeft: "1.2rem", fontSize: "0.85rem" }}>
            {log.map((d) => (
              <li key={d.notificationId}>
                <code>{d.notificationId}</code> — {d.attempts.length} channel(s)
                {d.escalated ? (
                  <span className="pill critical" style={{ marginLeft: "0.5rem" }}>
                    escalated
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ChannelPrefs({
  ch,
  prefs,
  onChange,
}: {
  ch: Channel;
  prefs: UserNotificationPreferences;
  onChange: (ch: Channel, patch: Partial<UserNotificationPreferences["channels"][Channel]>) => void;
}) {
  const pref = prefs.channels[ch];
  return (
    <fieldset style={{ border: "1px solid var(--border)", borderRadius: 8, marginBottom: "0.75rem", padding: "0.6rem" }}>
      <legend style={{ fontSize: "0.85rem", textTransform: "capitalize" }}>{ch}</legend>
      <label className="toggle">
        <input type="checkbox" checked={pref.enabled} onChange={(e) => onChange(ch, { enabled: e.target.checked })} />
        Enabled
      </label>
      <label>
        Destination (sample)
        <input value={pref.destination ?? ""} onChange={(e) => onChange(ch, { destination: e.target.value })} />
      </label>
    </fieldset>
  );
}