import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Cpu,
  Gauge,
  HardDrive,
  LayoutDashboard,
  LoaderCircle,
  MemoryStick,
  MoreHorizontal,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Terminal,
  Timer,
  TriangleAlert,
  X,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { dashboardApi } from "./api";
import type {
  AgentStatus,
  DashboardEvent,
  DashboardSettings,
  DashboardStatus,
  MetricKey,
  MetricsResponse,
  Workload,
} from "../shared/types";

type PageId = "overview" | "metrics" | "workloads" | "agent" | "settings";

const navigation: { id: PageId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "metrics", label: "Metrics", icon: Activity },
  { id: "workloads", label: "Workloads", icon: Cpu },
  { id: "agent", label: "AI agent", icon: Bot },
];

const metricDetails: Record<
  MetricKey,
  { label: string; short: string; unit: "percent" | "bytes" | "count"; color: string; icon: typeof Cpu }
> = {
  cpu_percent: {
    label: "CPU utilization",
    short: "CPU",
    unit: "percent",
    color: "#8b7bff",
    icon: Cpu,
  },
  memory_percent: {
    label: "Memory utilization",
    short: "Memory",
    unit: "percent",
    color: "#35c7a2",
    icon: MemoryStick,
  },
  network_rx_bytes_per_sec: {
    label: "Network received",
    short: "Network RX",
    unit: "bytes",
    color: "#4ca5ff",
    icon: ArrowDownToLine,
  },
  network_tx_bytes_per_sec: {
    label: "Network transmitted",
    short: "Network TX",
    unit: "bytes",
    color: "#c27bff",
    icon: ArrowUpFromLine,
  },
  disk_read_bytes_per_sec: {
    label: "Disk read",
    short: "Disk read",
    unit: "bytes",
    color: "#e5aa54",
    icon: HardDrive,
  },
  disk_write_bytes_per_sec: {
    label: "Disk write",
    short: "Disk write",
    unit: "bytes",
    color: "#f17f72",
    icon: HardDrive,
  },
  pod_restart_count: {
    label: "Pod restarts",
    short: "Restarts",
    unit: "count",
    color: "#f17f72",
    icon: RotateCw,
  },
  pod_count: {
    label: "Running pods",
    short: "Pods",
    unit: "count",
    color: "#36b9c9",
    icon: Network,
  },
  gpu_percent: {
    label: "GPU utilization",
    short: "GPU",
    unit: "percent",
    color: "#d879c5",
    icon: Zap,
  },
};

const overviewMetrics: MetricKey[] = [
  "cpu_percent",
  "memory_percent",
  "network_rx_bytes_per_sec",
  "pod_restart_count",
];
const allMetricKeys = Object.keys(metricDetails) as MetricKey[];

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB/s`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(2)} MB/s`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB/s`;
  return `${value.toFixed(0)} B/s`;
}

function formatMetric(value: number | null | undefined, unit: "percent" | "bytes" | "count"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "No data";
  if (unit === "percent") return `${value.toFixed(1)}%`;
  if (unit === "bytes") return formatBytes(value);
  return Math.round(value).toLocaleString();
}

function formatTime(timestamp: string | null | undefined): string {
  if (!timestamp) return "Not available";
  const value = new Date(timestamp);
  return Number.isNaN(value.getTime())
    ? "Not available"
    : value.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function metricTone(key: MetricKey, value: number | null | undefined, settings?: DashboardSettings): string {
  if (value === null || value === undefined) return "neutral";
  if (key === "cpu_percent" && settings) {
    if (value >= settings.thresholds.cpuCritical) return "critical";
    if (value >= settings.thresholds.cpuWarning) return "warning";
  }
  if (key === "memory_percent" && settings) {
    if (value >= settings.thresholds.memoryCritical) return "critical";
    if (value >= settings.thresholds.memoryWarning) return "warning";
  }
  if (key === "pod_restart_count" && settings && value >= settings.thresholds.restartCritical) {
    return "critical";
  }
  return "healthy";
}

function App() {
  const [page, setPage] = useState<PageId>("overview");
  const [settings, setSettings] = useState<DashboardSettings | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<DashboardSettings | null>(null);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [status, setStatus] = useState<DashboardStatus | null>(null);
  const [workload, setWorkload] = useState<Workload | null>(null);
  const [agent, setAgent] = useState<AgentStatus | null>(null);
  const [events, setEvents] = useState<DashboardEvent[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [scaleValue, setScaleValue] = useState(1);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    const results = await Promise.allSettled([
      dashboardApi.getMetrics(),
      dashboardApi.getStatus(),
      dashboardApi.getWorkload(),
      dashboardApi.getAgent(),
      dashboardApi.getEvents(),
    ]);
    const messages: string[] = [];
    if (results[0].status === "fulfilled") {
      setMetrics(results[0].value);
      setLastUpdated(results[0].value.current.timestamp);
    } else {
      messages.push(`Metrics: ${results[0].reason instanceof Error ? results[0].reason.message : "request failed"}`);
    }
    if (results[1].status === "fulfilled") setStatus(results[1].value);
    else messages.push(`Status: ${results[1].reason instanceof Error ? results[1].reason.message : "request failed"}`);
    if (results[2].status === "fulfilled") {
      setWorkload(results[2].value);
      setScaleValue(results[2].value.desiredReplicas);
    } else {
      messages.push(`Workload: ${results[2].reason instanceof Error ? results[2].reason.message : "request failed"}`);
    }
    if (results[3].status === "fulfilled") setAgent(results[3].value);
    else messages.push(`Agent: ${results[3].reason instanceof Error ? results[3].reason.message : "request failed"}`);
    if (results[4].status === "fulfilled") setEvents(results[4].value);
    else messages.push(`Events: ${results[4].reason instanceof Error ? results[4].reason.message : "request failed"}`);
    setError(messages.length ? messages.join(" · ") : null);
    setRefreshing(false);
    setLoading(false);
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const current = await dashboardApi.getSettings();
      setSettings(current);
      setSettingsDraft(current);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load dashboard settings.");
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (!settings) return;
    void refresh();
    if (!settings.autoRefresh) return;
    const timer = window.setInterval(() => void refresh(), settings.refreshIntervalSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [refresh, settings?.autoRefresh, settings?.refreshIntervalSeconds, settings?.namespace, settings?.deploymentName, settings?.prometheusUrl]);

  useEffect(() => {
    const theme = settings?.theme ?? "dark";
    document.documentElement.dataset.theme =
      theme === "system"
        ? window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark"
        : theme;
    document.documentElement.dataset.compact = settings?.compactMode ? "true" : "false";
  }, [settings?.theme, settings?.compactMode]);

  const activeTitle = navigation.find((item) => item.id === page)?.label ?? "Settings";
  const connected = Boolean(status?.prometheus.connected && status.kubernetes.connected);
  const visibleMetricKeys = useMemo(
    () => allMetricKeys.filter((key) => settings?.metricsVisibility[key] !== false),
    [settings?.metricsVisibility],
  );

  async function saveSettings() {
    if (!settingsDraft) return;
    setBusyAction(true);
    try {
      const saved = await dashboardApi.saveSettings(settingsDraft);
      const withKeyStatus = {
        ...saved,
        apiKeyConfigured: settings?.apiKeyConfigured,
      };
      setSettings(withKeyStatus);
      setSettingsDraft(withKeyStatus);
      setNotice({ message: "Dashboard preferences saved." });
      await refresh();
    } catch (reason) {
      setNotice({
        message: reason instanceof Error ? reason.message : "Could not save dashboard settings.",
        error: true,
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function saveApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyAction(true);
    try {
      const result = await dashboardApi.saveApiKey(apiKeyInput);
      const updated = await dashboardApi.getSettings();
      setSettings(updated);
      setSettingsDraft(updated);
      setApiKeyInput("");
      setNotice({
        message: result.persisted
          ? "API key encrypted and saved to OS-secured local storage."
          : "API key is available for this session only; OS secure storage is unavailable.",
        error: !result.persisted,
      });
    } catch (reason) {
      setNotice({
        message: reason instanceof Error ? reason.message : "Could not save the API key.",
        error: true,
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function controlAgent(action: "start" | "stop") {
    setBusyAction(true);
    try {
      const result = await dashboardApi.controlAgent(action);
      setAgent(result);
      setNotice({ message: action === "start" ? "AI agent started." : "AI agent stopped." });
      await refresh();
    } catch (reason) {
      setNotice({
        message: reason instanceof Error ? reason.message : `Could not ${action} the agent.`,
        error: true,
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function runAction(action: Record<string, unknown>, successMessage: string) {
    setBusyAction(true);
    try {
      const result = await dashboardApi.runAction(action);
      setNotice({ message: result.message || successMessage });
      await refresh();
    } catch (reason) {
      setNotice({
        message: reason instanceof Error ? reason.message : "Kubernetes action failed.",
        error: true,
      });
    } finally {
      setBusyAction(false);
    }
  }

  function updateDraft(patch: Partial<DashboardSettings>) {
    setSettingsDraft((current) => (current ? { ...current, ...patch } : current));
  }

  if (!settings && loading) {
    return <LoadingScreen message="Starting local dashboard services…" />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><ShieldCheck size={19} strokeWidth={2.2} /></div>
          <div>
            <span className="brand-name">KubePilot</span>
            <span className="brand-caption">HEALING CONTROL PLANE</span>
          </div>
        </div>
        <div className="cluster-card">
          <span className={`cluster-indicator ${connected ? "online" : "offline"}`} />
          <div className="cluster-copy">
            <span className="cluster-name">{connected ? "Cluster connected" : "Cluster status"}</span>
            <span className="cluster-detail">{settings?.namespace ?? "prod"} · {settings?.deploymentName ?? "cpu-demo-app"}</span>
          </div>
          <ChevronDown size={14} className="muted-icon" />
        </div>
        <span className="nav-section">MONITOR</span>
        <nav className="main-nav" aria-label="Main navigation">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              className={`nav-item ${page === id ? "active" : ""}`}
              key={id}
              onClick={() => setPage(id)}
              type="button"
            >
              <Icon size={17} strokeWidth={1.8} />
              <span>{label}</span>
              {id === "agent" && agent?.running && <span className="nav-live-dot" />}
            </button>
          ))}
        </nav>
        <span className="nav-section tools-section">PREFERENCES</span>
        <nav className="main-nav" aria-label="Preferences">
          <button
            className={`nav-item ${page === "settings" ? "active" : ""}`}
            onClick={() => setPage("settings")}
            type="button"
          >
            <SlidersHorizontal size={17} strokeWidth={1.8} />
            <span>Settings</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-agent">
            <div className={`agent-avatar ${agent?.running ? "active" : ""}`}><Bot size={17} /></div>
            <div className="agent-summary">
              <span className="agent-summary-title">AI healing agent</span>
              <span className="agent-summary-state">{agent?.running ? "Monitoring now" : "Standing by"}</span>
            </div>
            <span className={`status-pip ${agent?.running ? "online" : ""}`} />
          </div>
          <button className="user-profile" type="button" onClick={() => setPage("settings")}>
            <div className="profile-avatar">K</div>
            <div className="profile-copy">
              <span>Local operator</span>
              <span>Desktop session</span>
            </div>
            <MoreHorizontal size={17} />
          </button>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Control plane</span><span className="breadcrumb-separator">/</span><strong>{activeTitle}</strong>
          </div>
          <div className="topbar-actions">
            <span className="updated-label">
              <span className={`status-pip ${connected ? "online" : ""}`} />
              {connected ? "Live connection" : "Connection issue"}
            </span>
            <span className="topbar-divider" />
            <span className="last-updated">Updated {formatTime(lastUpdated)}</span>
            <button className="icon-button" type="button" title="Refresh data" onClick={() => void refresh()} disabled={refreshing}>
              <RefreshCw size={16} className={refreshing ? "spin" : ""} />
            </button>
            <button className="icon-button" type="button" title="Settings" onClick={() => setPage("settings")}>
              <Settings2 size={17} />
            </button>
          </div>
        </header>

        <div className="page-content">
          {error && (
            <div className="connection-banner" role="status">
              <AlertTriangle size={17} />
              <span>{error}</span>
              <button type="button" className="banner-close" onClick={() => setError(null)} aria-label="Dismiss error"><X size={15} /></button>
            </div>
          )}
          {notice && (
            <div className={`notice-banner ${notice.error ? "error" : "success"}`} role="status">
              {notice.error ? <TriangleAlert size={16} /> : <CheckCircle2 size={16} />}
              <span>{notice.message}</span>
              <button type="button" className="banner-close" onClick={() => setNotice(null)} aria-label="Dismiss notice"><X size={15} /></button>
            </div>
          )}
          {page === "overview" && (
            <OverviewPage
              settings={settings}
              metrics={metrics}
              status={status}
              workload={workload}
              agent={agent}
              events={events}
              refreshing={refreshing}
              onNavigate={setPage}
              onAgentToggle={() => void controlAgent(agent?.running ? "stop" : "start")}
              onOpenGrafana={() => void window.desktop.openExternal("http://localhost:3000")}
              onRefresh={() => void refresh()}
            />
          )}
          {page === "metrics" && (
            <MetricsPage
              metrics={metrics}
              settings={settings}
              visibleKeys={visibleMetricKeys}
              onNavigateSettings={() => setPage("settings")}
            />
          )}
          {page === "workloads" && (
            <WorkloadsPage
              settings={settings}
              workload={workload}
              scaleValue={scaleValue}
              busy={busyAction}
              onScaleChange={setScaleValue}
              onScale={() => void runAction({ action: "scale", replicas: scaleValue }, "Replica count updated.")}
              onIncreaseCpu={() => void runAction({ action: "increase_cpu_limit" }, "CPU limit increased.")}
              onRestart={() => {
                if (window.confirm(`Restart all pods for ${workload?.name ?? "this deployment"}? This will trigger a rolling restart.`)) {
                  void runAction({ action: "restart", confirmed: true }, "Rolling restart started.");
                }
              }}
            />
          )}
          {page === "agent" && (
            <AgentPage
              agent={agent}
              busy={busyAction}
              apiKeyConfigured={Boolean(settings?.apiKeyConfigured)}
              onToggle={() => void controlAgent(agent?.running ? "stop" : "start")}
              onSettings={() => setPage("settings")}
            />
          )}
          {page === "settings" && settingsDraft && settings && (
            <SettingsPage
              settings={settingsDraft}
              savedSettings={settings}
              busy={busyAction}
              apiKeyInput={apiKeyInput}
              showApiKey={showApiKey}
              onChange={updateDraft}
              onSave={saveSettings}
              onApiKeyInput={setApiKeyInput}
              onToggleApiKey={() => setShowApiKey((current) => !current)}
              onSaveApiKey={saveApiKey}
              onClearApiKey={() => {
                void (async () => {
                  setBusyAction(true);
                  try {
                    await dashboardApi.saveApiKey("");
                    const updated = await dashboardApi.getSettings();
                    setSettings(updated);
                    setSettingsDraft(updated);
                    setNotice({ message: "Stored API key removed." });
                  } catch (reason) {
                    setNotice({ message: reason instanceof Error ? reason.message : "Could not remove API key.", error: true });
                  } finally {
                    setBusyAction(false);
                  }
                })();
              }}
            />
          )}
        </div>
      </main>
      {refreshing && <div className="refresh-indicator" aria-hidden="true" />}
    </div>
  );
}

function LoadingScreen({ message }: { message: string }) {
  return (
    <div className="loading-screen">
      <div className="loading-mark"><ShieldCheck size={24} /></div>
      <LoaderCircle className="spin" size={18} />
      <span>{message}</span>
    </div>
  );
}

function PageHeading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  );
}

function MetricCard({
  metricKey,
  value,
  settings,
  history,
  index,
}: {
  metricKey: MetricKey;
  value: number | null | undefined;
  settings?: DashboardSettings | null;
  history?: MetricsResponse["history"];
  index?: number;
}) {
  const info = metricDetails[metricKey];
  const Icon = info.icon;
  const formatted = formatMetric(value, info.unit);
  const points = (history ?? []).map((sample) => ({
    time: sample.timestamp,
    value: sample.metrics[metricKey],
  }));
  const firstValue = points.find((point) => point.value !== null)?.value;
  const delta =
    value !== null && value !== undefined && firstValue !== null && firstValue !== undefined
      ? value - firstValue
      : null;

  return (
    <article className={`metric-card metric-card-${index ?? 0}`}>
      <div className="metric-card-top">
        <div className="metric-icon" style={{ color: info.color, backgroundColor: `${info.color}16` }}>
          <Icon size={17} strokeWidth={1.9} />
        </div>
        <span className={`metric-state ${metricTone(metricKey, value, settings ?? undefined)}`}>
          <span className="metric-state-dot" />
          {value === null || value === undefined ? "No signal" : metricTone(metricKey, value, settings ?? undefined)}
        </span>
      </div>
      <div className="metric-name">{info.label}</div>
      <div className="metric-value">{formatted}</div>
      <div className="metric-card-footer">
        {delta !== null ? (
          <span className={`metric-delta ${delta > 0 ? "up" : "down"}`}>
            {delta > 0 ? "+" : ""}{formatMetric(delta, info.unit)} <span>since first sample</span>
          </span>
        ) : (
          <span className="subtle-copy">Collecting metric history</span>
        )}
        <Sparkline points={points.map((point) => point.value)} color={info.color} />
      </div>
    </article>
  );
}

function Sparkline({ points, color }: { points: (number | null)[]; color: string }) {
  const data = points.map((value, index) => ({ index, value }));
  if (!data.length) return <span className="sparkline-placeholder" />;
  return (
    <div className="sparkline">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id={`spark-${color.replace("#", "")}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            fill={`url(#spark-${color.replace("#", "")})`}
            strokeWidth={1.8}
            connectNulls
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function MetricChart({
  metricKey,
  history,
  className = "",
}: {
  metricKey: MetricKey;
  history: MetricsResponse["history"];
  className?: string;
}) {
  const info = metricDetails[metricKey];
  const data = history.map((sample) => ({
    time: formatTime(sample.timestamp),
    value: sample.metrics[metricKey],
  }));
  const hasData = data.some((point) => point.value !== null && point.value !== undefined);
  return (
    <section className={`panel chart-panel ${className}`}>
      <div className="panel-heading">
        <div className="chart-title-wrap">
          <span className="chart-legend-dot" style={{ background: info.color }} />
          <div>
            <h2>{info.label}</h2>
            <span className="panel-subtitle">Deployment · sampled locally</span>
          </div>
        </div>
        <button className="more-button" type="button" aria-label={`${info.label} chart options`}><MoreHorizontal size={18} /></button>
      </div>
      <div className="chart-container">
        {hasData ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 6, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id={`fill-${metricKey}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={info.color} stopOpacity={0.2} />
                  <stop offset="95%" stopColor={info.color} stopOpacity={0.015} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="time" tickLine={false} axisLine={false} minTickGap={25} tick={{ fill: "var(--text-faint)", fontSize: 10 }} />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={48}
                tick={{ fill: "var(--text-faint)", fontSize: 10 }}
                tickFormatter={(value: number) => info.unit === "bytes" ? formatBytes(value) : `${value}${info.unit === "percent" ? "%" : ""}`}
              />
              <Tooltip
                contentStyle={{ background: "var(--tooltip-bg)", border: "1px solid var(--border-strong)", borderRadius: 9, color: "var(--text-primary)", fontSize: 12 }}
                labelStyle={{ color: "var(--text-muted)", marginBottom: 4 }}
                formatter={(value) => [
                  formatMetric(typeof value === "number" ? value : null, info.unit),
                  info.short,
                ]}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={info.color}
                fill={`url(#fill-${metricKey})`}
                strokeWidth={2}
                connectNulls
                isAnimationActive={false}
                activeDot={{ r: 3, strokeWidth: 0 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <EmptyState icon={<Activity size={19} />} title="Waiting for samples" text="Metrics will appear as soon as Prometheus returns data." compact />
        )}
      </div>
    </section>
  );
}

function OverviewPage({
  settings,
  metrics,
  status,
  workload,
  agent,
  events,
  refreshing,
  onNavigate,
  onAgentToggle,
  onOpenGrafana,
  onRefresh,
}: {
  settings: DashboardSettings | null;
  metrics: MetricsResponse | null;
  status: DashboardStatus | null;
  workload: Workload | null;
  agent: AgentStatus | null;
  events: DashboardEvent[];
  refreshing: boolean;
  onNavigate: (page: PageId) => void;
  onAgentToggle: () => void;
  onOpenGrafana: () => void;
  onRefresh: () => void;
}) {
  const current = metrics?.current.metrics;
  const servicesOnline = Number(Boolean(status?.prometheus.connected)) + Number(Boolean(status?.kubernetes.connected));
  const healthyPods = workload?.readyReplicas === workload?.desiredReplicas && (workload?.desiredReplicas ?? 0) > 0;
  return (
    <>
      <PageHeading
        eyebrow="CLUSTER OBSERVABILITY"
        title="Good to see you, operator"
        description={`Your workloads are ${healthyPods ? "healthy and reporting" : "being monitored"} across ${settings?.namespace ?? "your cluster"}.`}
        actions={
          <>
            <button className="button button-secondary" type="button" onClick={onOpenGrafana}>
              <Activity size={15} /> Open Grafana
            </button>
            <button className="button button-primary" type="button" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw size={15} className={refreshing ? "spin" : ""} /> Refresh data
            </button>
          </>
        }
      />

      <section className={`health-strip ${healthyPods && servicesOnline === 2 ? "health-good" : "health-attention"}`}>
        <div className="health-icon">{healthyPods && servicesOnline === 2 ? <CheckCircle2 size={19} /> : <AlertTriangle size={19} />}</div>
        <div className="health-copy">
          <strong>{healthyPods && servicesOnline === 2 ? "All systems operational" : "Some signals need attention"}</strong>
          <span>
            {workload ? `${workload.readyReplicas}/${workload.desiredReplicas} replicas ready` : "Deployment state unavailable"}
            <span className="health-dot">·</span>
            {servicesOnline}/2 integrations connected
          </span>
        </div>
        <div className="health-services">
          <ServicePill label="Prometheus" connected={Boolean(status?.prometheus.connected)} />
          <ServicePill label="Kubernetes" connected={Boolean(status?.kubernetes.connected)} />
        </div>
      </section>

      <div className="section-title-row">
        <div>
          <h2 className="section-title">Live signals</h2>
          <span className="section-caption">A real-time view of your selected workload</span>
        </div>
        <button className="text-button" type="button" onClick={() => onNavigate("metrics")}>View all metrics <span>→</span></button>
      </div>
      <div className="metric-grid overview-grid">
        {overviewMetrics.map((key, index) => (
          <MetricCard key={key} metricKey={key} value={current?.[key]} settings={settings} history={metrics?.history} index={index} />
        ))}
      </div>

      <div className="chart-grid overview-charts">
        <MetricChart metricKey="cpu_percent" history={metrics?.history ?? []} />
        <MetricChart metricKey="memory_percent" history={metrics?.history ?? []} />
      </div>

      <div className="overview-lower-grid">
        <section className="panel deployment-panel">
          <div className="panel-heading">
            <div>
              <h2>Workload health</h2>
              <span className="panel-subtitle">Deployment status and pod readiness</span>
            </div>
            <button className="text-button" type="button" onClick={() => onNavigate("workloads")}>Manage <span>→</span></button>
          </div>
          {workload ? (
            <>
              <div className="deployment-summary">
                <div className="deployment-icon"><Cpu size={18} /></div>
                <div className="deployment-name">
                  <strong>{workload.name}</strong>
                  <span>{workload.namespace} namespace</span>
                </div>
                <span className={`deployment-state ${healthyPods ? "ready" : "warning"}`}>
                  <span className="metric-state-dot" />{healthyPods ? "Ready" : "Degraded"}
                </span>
              </div>
              <div className="replica-progress">
                <div className="replica-progress-label"><span>Ready replicas</span><strong>{workload.readyReplicas} <small>/ {workload.desiredReplicas}</small></strong></div>
                <div className="progress-track"><span style={{ width: `${workload.desiredReplicas ? Math.min(100, (workload.readyReplicas / workload.desiredReplicas) * 100) : 0}%` }} /></div>
              </div>
              <div className="deployment-meta">
                <span><Cpu size={13} /> CPU limit <strong>{workload.cpuLimit ?? "Not set"}</strong></span>
                <span><MemoryStick size={13} /> Memory <strong>{workload.memoryLimit ?? "Not set"}</strong></span>
              </div>
            </>
          ) : <EmptyState icon={<Cpu size={18} />} title="Workload unavailable" text="Check Kubernetes connectivity and the selected namespace." compact />}
        </section>

        <section className="panel agent-panel">
          <div className="panel-heading">
            <div>
              <h2>AI healing agent</h2>
              <span className="panel-subtitle">Autonomous workload remediation</span>
            </div>
            <div className={`agent-mode ${agent?.running ? "running" : ""}`}>
              <span className="status-pip" />{agent?.running ? "Active" : "Standby"}
            </div>
          </div>
          <div className="agent-feature">
            <div className={`agent-feature-icon ${agent?.running ? "active" : ""}`}><Bot size={20} /></div>
            <div>
              <strong>{agent?.running ? "Monitoring workload" : "Agent is paused"}</strong>
              <span>{agent?.running ? `Started ${formatTime(agent.startedAt)}` : "Start it when you're ready to enable healing."}</span>
            </div>
          </div>
          <div className="agent-feature-meta">
            <span><Timer size={14} /> Check interval</span>
            <strong>{settings?.agentCheckIntervalSeconds ?? 30}s</strong>
          </div>
          <button className={`button agent-toggle ${agent?.running ? "button-stop" : "button-primary"}`} type="button" onClick={onAgentToggle} disabled={!agent?.running && !settings?.apiKeyConfigured}>
            {agent?.running ? <><Square size={14} fill="currentColor" /> Stop healing agent</> : <><Play size={14} fill="currentColor" /> Start healing agent</>}
          </button>
          {!agent?.running && !settings?.apiKeyConfigured && <button className="inline-hint" type="button" onClick={() => onNavigate("settings")}>Add your Groq API key in Settings to enable the agent.</button>}
        </section>
      </div>

      <section className="panel events-panel">
        <div className="panel-heading">
          <div>
            <h2>Recent activity</h2>
            <span className="panel-subtitle">Operator actions from this dashboard session</span>
          </div>
          <button className="more-button" type="button" aria-label="More activity options"><MoreHorizontal size={18} /></button>
        </div>
        {events.length ? (
          <div className="events-list">
            {events.slice(0, 4).map((event) => (
              <div className="event-row" key={`${event.timestamp}-${event.message}`}>
                <span className={`event-icon ${event.type}`}><Check size={14} /></span>
                <span className="event-message">{event.message}</span>
                <time>{formatTime(event.timestamp)}</time>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-activity"><span className="empty-activity-icon"><CircleHelp size={17} /></span><span>No dashboard actions yet. Workload changes will appear here.</span></div>
        )}
      </section>
    </>
  );
}

function ServicePill({ label, connected }: { label: string; connected: boolean }) {
  return <span className={`service-pill ${connected ? "connected" : "disconnected"}`}><span className="status-pip" />{label}</span>;
}

function MetricsPage({
  metrics,
  settings,
  visibleKeys,
  onNavigateSettings,
}: {
  metrics: MetricsResponse | null;
  settings: DashboardSettings | null;
  visibleKeys: MetricKey[];
  onNavigateSettings: () => void;
}) {
  return (
    <>
      <PageHeading
        eyebrow="OBSERVABILITY"
        title="Metrics explorer"
        description="Inspect the signals Prometheus is collecting for your selected workload."
        actions={<button className="button button-secondary" type="button" onClick={onNavigateSettings}><SlidersHorizontal size={15} /> Customize metrics</button>}
      />
      <div className="metric-grid all-metrics-grid">
        {visibleKeys.map((key, index) => (
          <MetricCard key={key} metricKey={key} value={metrics?.current.metrics[key]} settings={settings} history={metrics?.history} index={index} />
        ))}
      </div>
      <div className="chart-grid metrics-charts">
        {visibleKeys.map((key) => <MetricChart key={key} metricKey={key} history={metrics?.history ?? []} />)}
      </div>
      {visibleKeys.length === 0 && <EmptyState icon={<Activity size={20} />} title="No metrics selected" text="Enable at least one signal in Settings to populate this page." />}
    </>
  );
}

function WorkloadsPage({
  settings,
  workload,
  scaleValue,
  busy,
  onScaleChange,
  onScale,
  onIncreaseCpu,
  onRestart,
}: {
  settings: DashboardSettings | null;
  workload: Workload | null;
  scaleValue: number;
  busy: boolean;
  onScaleChange: (value: number) => void;
  onScale: () => void;
  onIncreaseCpu: () => void;
  onRestart: () => void;
}) {
  const allReady = Boolean(workload && workload.readyReplicas === workload.desiredReplicas);
  return (
    <>
      <PageHeading
        eyebrow="KUBERNETES"
        title="Workload management"
        description="Inspect pod health and make bounded, auditable changes to the selected deployment."
      />
      {workload ? (
        <>
          <section className="panel workload-header-panel">
            <div className="workload-identity">
              <div className="workload-large-icon"><Cpu size={22} /></div>
              <div>
                <span className="eyebrow">DEPLOYMENT</span>
                <h2>{workload.name}</h2>
                <span className="workload-namespace">{workload.namespace} namespace · CPU {workload.cpuLimit ?? "limit unavailable"} · Memory {workload.memoryLimit ?? "limit unavailable"}</span>
              </div>
            </div>
            <div className={`deployment-state ${allReady ? "ready" : "warning"}`}><span className="metric-state-dot" />{allReady ? "Healthy" : "Needs attention"}</div>
          </section>
          <div className="workload-stats-grid">
            <MiniStat label="Desired replicas" value={workload.desiredReplicas.toString()} icon={<LayersIcon />} />
            <MiniStat label="Ready replicas" value={`${workload.readyReplicas} / ${workload.desiredReplicas}`} icon={<CheckCircle2 size={16} />} tone={allReady ? "good" : "warning"} />
            <MiniStat label="Updated replicas" value={workload.updatedReplicas.toString()} icon={<RotateCw size={16} />} />
            <MiniStat label="Pod count" value={workload.pods.length.toString()} icon={<Network size={16} />} />
          </div>
          <div className="workload-layout">
            <section className="panel pod-panel">
              <div className="panel-heading">
                <div><h2>Pods</h2><span className="panel-subtitle">Live containers for {workload.name}</span></div>
                <span className="pod-count">{workload.pods.length} total</span>
              </div>
              {workload.pods.length ? (
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>Pod</th><th>Status</th><th>Ready</th><th>Restarts</th><th>Started</th></tr></thead>
                    <tbody>
                      {workload.pods.map((pod) => (
                        <tr key={pod.name}>
                          <td><span className="pod-name"><span className={`pod-phase-dot ${pod.phase.toLowerCase()}`} />{pod.name}</span></td>
                          <td><span className={`pod-phase ${pod.phase.toLowerCase()}`}>{pod.phase}</span></td>
                          <td>{pod.ready} / {pod.containers}</td>
                          <td><span className={pod.restarts ? "restart-value" : ""}>{pod.restarts}</span></td>
                          <td className="muted-cell">{pod.startedAt ? formatTime(pod.startedAt) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyState icon={<Network size={18} />} title="No matching pods" text="The deployment may be scaling or its label selector may not match any pods." compact />}
            </section>
            <section className="panel controls-panel">
              <div className="panel-heading">
                <div><h2>Safe controls</h2><span className="panel-subtitle">Changes are applied through Kubernetes</span></div>
                <ShieldCheck size={17} className="safe-icon" />
              </div>
              <div className="control-field">
                <label htmlFor="replica-count">Scale replicas</label>
                <div className="scale-control">
                  <input id="replica-count" type="number" min={1} max={settings?.maxReplicas ?? 10} value={scaleValue} onChange={(event) => onScaleChange(Number(event.target.value))} />
                  <button className="button button-primary" type="button" onClick={onScale} disabled={busy || scaleValue < 1 || scaleValue > (settings?.maxReplicas ?? 10)}>
                    {busy ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} Apply
                  </button>
                </div>
                <span className="field-note">Allowed range: 1–{settings?.maxReplicas ?? 10} replicas.</span>
              </div>
              <div className="control-separator" />
              <div className="control-action-row">
                <div className="control-action-icon"><Cpu size={16} /></div>
                <div className="control-action-copy"><strong>Increase CPU limit</strong><span>+200m, up to {settings?.maxCpuLimitCores ?? 2} cores</span></div>
                <button className="small-action-button" type="button" onClick={onIncreaseCpu} disabled={busy}><ChevronDown size={15} className="rotate-left" /></button>
              </div>
              <div className="control-action-row danger-row">
                <div className="control-action-icon danger"><RotateCw size={15} /></div>
                <div className="control-action-copy"><strong>Restart deployment</strong><span>Triggers a rolling restart</span></div>
                <button className="small-action-button danger" type="button" onClick={onRestart} disabled={busy}><RotateCw size={15} /></button>
              </div>
              <div className="safety-note"><ShieldCheck size={14} /> Restart requires confirmation. Scale and CPU changes honor your configured safety limits.</div>
            </section>
          </div>
        </>
      ) : <EmptyState icon={<Network size={20} />} title="Workload status unavailable" text="Check Kubernetes connectivity and verify the namespace and deployment in Settings." />}
    </>
  );
}

function LayersIcon() {
  return <div className="layers-icon"><span /><span /><span /></div>;
}

function MiniStat({ label, value, icon, tone }: { label: string; value: string; icon: ReactNode; tone?: string }) {
  return <div className={`mini-stat ${tone ?? ""}`}><span className="mini-stat-icon">{icon}</span><div><span>{label}</span><strong>{value}</strong></div></div>;
}

function AgentPage({
  agent,
  busy,
  apiKeyConfigured,
  onToggle,
  onSettings,
}: {
  agent: AgentStatus | null;
  busy: boolean;
  apiKeyConfigured: boolean;
  onToggle: () => void;
  onSettings: () => void;
}) {
  return (
    <>
      <PageHeading
        eyebrow="AUTOMATION"
        title="AI healing agent"
        description="Control the existing Python controller and review its live decision log."
        actions={
          <button
            className={`button ${agent?.running ? "button-stop" : "button-primary"}`}
            type="button"
            onClick={onToggle}
            disabled={busy || (!agent?.running && !apiKeyConfigured)}
          >
            {busy ? <LoaderCircle size={15} className="spin" /> : agent?.running ? <Square size={13} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
            {agent?.running ? "Stop agent" : "Start agent"}
          </button>
        }
      />
      <section className={`agent-status-card ${agent?.running ? "running" : ""}`}>
        <div className="agent-status-art"><div className="pulse-ring ring-one" /><div className="pulse-ring ring-two" /><div className="agent-core"><Bot size={25} /></div></div>
        <div className="agent-status-copy">
          <div className="agent-status-tag"><span className="status-pip" />{agent?.running ? "RUNNING" : "STOPPED"}</div>
          <h2>{agent?.running ? "Healing loop is active" : "Agent is standing by"}</h2>
          <p>{agent?.running ? "The controller is sampling Prometheus and applying its configured remediation policy." : "Start the controller when you want the existing AI policy to manage this workload."}</p>
          <div className="agent-status-meta">
            <span><Timer size={14} /> Started <strong>{agent?.startedAt ? formatTime(agent.startedAt) : "—"}</strong></span>
            <span><Terminal size={14} /> Process <strong>{agent?.pid ?? "Not running"}</strong></span>
          </div>
          {!apiKeyConfigured && <button className="inline-hint" type="button" onClick={onSettings}>Configure a Groq API key in Settings to start the agent.</button>}
        </div>
        <div className="agent-check-card">
          <span>Safety</span>
          <ShieldCheck size={17} />
          <strong>CLI policy</strong>
          <small>Same controller and Kubernetes permissions as the command line.</small>
        </div>
      </section>
      <section className="panel logs-panel">
        <div className="panel-heading">
          <div><h2>Agent output</h2><span className="panel-subtitle">Most recent controller messages · retained for this session</span></div>
          <span className="log-count">{agent?.logs.length ?? 0} lines</span>
        </div>
        {agent?.logs.length ? (
          <div className="agent-logs" role="log" aria-live="polite">
            {agent.logs.slice(-120).map((line, index) => (
              <div className="agent-log-row" key={`${line.timestamp}-${index}`}>
                <time>{formatTime(line.timestamp)}</time><span>{line.message}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={<Terminal size={18} />} title="No agent output yet" text="Start the agent to view its metrics, reasoning, and remediation output here." compact />
        )}
      </section>
      <div className="agent-policy-note"><AlertTriangle size={16} /><span><strong>Autonomous actions:</strong> when active, the existing controller can scale or restart the configured deployment. Review its policy and resource caps before starting.</span></div>
    </>
  );
}

function SettingsPage({
  settings,
  savedSettings,
  busy,
  apiKeyInput,
  showApiKey,
  onChange,
  onSave,
  onApiKeyInput,
  onToggleApiKey,
  onSaveApiKey,
  onClearApiKey,
}: {
  settings: DashboardSettings;
  savedSettings: DashboardSettings;
  busy: boolean;
  apiKeyInput: string;
  showApiKey: boolean;
  onChange: (patch: Partial<DashboardSettings>) => void;
  onSave: () => void;
  onApiKeyInput: (value: string) => void;
  onToggleApiKey: () => void;
  onSaveApiKey: (event: FormEvent<HTMLFormElement>) => void;
  onClearApiKey: () => void;
}) {
  const dirty = JSON.stringify({ ...settings, apiKeyConfigured: undefined }) !== JSON.stringify({ ...savedSettings, apiKeyConfigured: undefined });
  function updateThreshold(key: keyof DashboardSettings["thresholds"], value: number) {
    onChange({ thresholds: { ...settings.thresholds, [key]: value } });
  }
  function updateVisibility(key: MetricKey, visible: boolean) {
    onChange({ metricsVisibility: { ...settings.metricsVisibility, [key]: visible } });
  }

  return (
    <>
      <PageHeading
        eyebrow="PREFERENCES"
        title="Dashboard settings"
        description="Tune the monitoring target, refresh behavior, AI model, safety bounds, and visual layout."
        actions={<span className="settings-save-state">{dirty ? <><span className="unsaved-dot" /> Unsaved changes</> : <><CheckCircle2 size={14} /> All changes saved</>}</span>}
      />
      <div className="settings-form">
        <section className="panel settings-section">
          <div className="settings-section-heading">
            <div className="settings-section-icon"><Network size={17} /></div>
            <div><h2>Monitoring target</h2><p>Choose the Prometheus endpoint and Kubernetes workload to monitor.</p></div>
          </div>
          <div className="form-grid">
            <Field label="Prometheus URL" hint="Use the local port-forward or a reachable Prometheus URL.">
              <input value={settings.prometheusUrl} onChange={(event) => onChange({ prometheusUrl: event.target.value })} placeholder="http://localhost:9090" required />
            </Field>
            <Field label="Kubernetes namespace" hint="Namespace containing the workload and its pods.">
              <input value={settings.namespace} onChange={(event) => onChange({ namespace: event.target.value })} placeholder="prod" required />
            </Field>
            <Field label="Deployment name" hint="Pod selection uses this deployment's generated pod-name prefix.">
              <input value={settings.deploymentName} onChange={(event) => onChange({ deploymentName: event.target.value })} placeholder="cpu-demo-app" required />
            </Field>
            <Field label="Data refresh interval" hint="How often the dashboard requests a fresh Prometheus sample.">
              <NumberInput value={settings.refreshIntervalSeconds} min={5} max={300} suffix="seconds" onChange={(value) => onChange({ refreshIntervalSeconds: value })} />
            </Field>
            <Field label="Auto-refresh" hint="Continue polling while the desktop window is open.">
              <Toggle checked={settings.autoRefresh} onChange={(value) => onChange({ autoRefresh: value })} label={settings.autoRefresh ? "Enabled" : "Paused"} />
            </Field>
          </div>
        </section>

        <section className="panel settings-section">
          <div className="settings-section-heading">
            <div className="settings-section-icon purple"><Bot size={17} /></div>
            <div><h2>AI controller</h2><p>These settings are passed to the existing Python CLI when the agent starts.</p></div>
          </div>
          <div className="form-grid">
            <Field label="OpenAI-compatible API base URL" hint="Groq is the default; compatible endpoints can also be used.">
              <input value={settings.llmBaseUrl} onChange={(event) => onChange({ llmBaseUrl: event.target.value })} placeholder="https://api.groq.com/openai/v1" required />
            </Field>
            <Field label="Model" hint="Model identifier accepted by the configured API.">
              <input value={settings.llmModel} onChange={(event) => onChange({ llmModel: event.target.value })} placeholder="openai/gpt-oss-120b" required />
            </Field>
            <Field label="Agent check interval" hint="Seconds between each complete metrics and decision cycle.">
              <NumberInput value={settings.agentCheckIntervalSeconds} min={5} max={3600} suffix="seconds" onChange={(value) => onChange({ agentCheckIntervalSeconds: value })} />
            </Field>
          </div>
          <form className="credential-form" onSubmit={onSaveApiKey}>
            <div className="credential-header">
              <div><strong>Groq API key</strong><span>Encrypted by Electron's OS-backed secure storage. It is never shown again or added to settings.json.</span></div>
              <span className={`credential-status ${savedSettings.apiKeyConfigured ? "configured" : ""}`}><span className="status-pip" />{savedSettings.apiKeyConfigured ? "Configured" : "Not configured"}</span>
            </div>
            <div className="secret-input-row">
              <input
                type={showApiKey ? "text" : "password"}
                autoComplete="new-password"
                value={apiKeyInput}
                onChange={(event) => onApiKeyInput(event.target.value)}
                placeholder={savedSettings.apiKeyConfigured ? "Enter a new key to replace the saved key" : "Paste your Groq API key"}
              />
              <button className="button button-secondary" type="button" onClick={onToggleApiKey}>{showApiKey ? "Hide" : "Show"}</button>
              <button className="button button-primary" type="submit" disabled={busy || !apiKeyInput.trim()}><Save size={14} /> Save key</button>
              {savedSettings.apiKeyConfigured && <button className="button button-quiet-danger" type="button" onClick={onClearApiKey} disabled={busy}><X size={14} /> Remove</button>}
            </div>
            <div className="field-note">If OS secure storage is unavailable, the key is held for this session only and the dashboard will warn you.</div>
          </form>
        </section>

        <section className="panel settings-section">
          <div className="settings-section-heading">
            <div className="settings-section-icon amber"><ShieldCheck size={17} /></div>
            <div><h2>Healing safety limits</h2><p>Bound manual scaling and CPU changes from the desktop dashboard.</p></div>
          </div>
          <div className="form-grid safety-fields">
            <Field label="Maximum replicas" hint="Manual scale actions cannot exceed this count.">
              <NumberInput value={settings.maxReplicas} min={1} max={50} suffix="pods" onChange={(value) => onChange({ maxReplicas: value })} />
            </Field>
            <Field label="Maximum CPU limit" hint="The desktop cannot raise the deployment above this limit.">
              <NumberInput value={settings.maxCpuLimitCores} min={0.1} max={64} step={0.1} suffix="cores" onChange={(value) => onChange({ maxCpuLimitCores: value })} />
            </Field>
            <Field label="CPU warning" hint="Dashboard warning indicator threshold.">
              <NumberInput value={settings.thresholds.cpuWarning} min={0} max={100} suffix="%" onChange={(value) => updateThreshold("cpuWarning", value)} />
            </Field>
            <Field label="CPU critical" hint="Dashboard critical indicator threshold.">
              <NumberInput value={settings.thresholds.cpuCritical} min={0} max={100} suffix="%" onChange={(value) => updateThreshold("cpuCritical", value)} />
            </Field>
            <Field label="Memory warning" hint="Dashboard warning indicator threshold.">
              <NumberInput value={settings.thresholds.memoryWarning} min={0} max={100} suffix="%" onChange={(value) => updateThreshold("memoryWarning", value)} />
            </Field>
            <Field label="Memory critical" hint="Dashboard critical indicator threshold.">
              <NumberInput value={settings.thresholds.memoryCritical} min={0} max={100} suffix="%" onChange={(value) => updateThreshold("memoryCritical", value)} />
            </Field>
            <Field label="Restart alert" hint="Flag this many cumulative pod restarts as critical.">
              <NumberInput value={settings.thresholds.restartCritical} min={0} max={100} suffix="restarts" onChange={(value) => updateThreshold("restartCritical", value)} />
            </Field>
          </div>
        </section>

        <section className="panel settings-section">
          <div className="settings-section-heading">
            <div className="settings-section-icon teal"><Gauge size={17} /></div>
            <div><h2>Appearance and metric visibility</h2><p>Personalize how signals are presented on this device.</p></div>
          </div>
          <div className="form-grid appearance-grid">
            <Field label="Color theme" hint="Choose a fixed theme or follow your operating system.">
              <select value={settings.theme} onChange={(event) => onChange({ theme: event.target.value as DashboardSettings["theme"] })}>
                <option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option>
              </select>
            </Field>
            <Field label="Compact layout" hint="Reduce panel spacing to fit more information.">
              <Toggle checked={settings.compactMode} onChange={(value) => onChange({ compactMode: value })} label={settings.compactMode ? "Compact" : "Comfortable"} />
            </Field>
          </div>
          <div className="visibility-title"><span>Visible signals</span><span>Choose what appears on the Metrics page</span></div>
          <div className="visibility-grid">
            {allMetricKeys.map((key) => {
              const info = metricDetails[key];
              return <label className="visibility-item" key={key}><span className="visibility-copy"><span className="visibility-dot" style={{ background: info.color }} /><span>{info.label}</span></span><input type="checkbox" checked={settings.metricsVisibility[key]} onChange={(event) => updateVisibility(key, event.target.checked)} /></label>;
            })}
          </div>
        </section>

        <div className="settings-footer">
          <span>{dirty ? "Your changes are not saved yet." : "Preferences are stored locally for this desktop user."}</span>
          <button className="button button-primary" type="button" onClick={onSave} disabled={busy || !dirty}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
            Save preferences
          </button>
        </div>
      </div>
    </>
  );
}

function Field({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return <div className="field"><label>{label}</label>{children}<span className="field-note">{hint}</span></div>;
}

function NumberInput({
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  return <div className="number-input"><input type="number" value={value} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.target.value))} /><span>{suffix}</span></div>;
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return <button className={`toggle-row ${checked ? "checked" : ""}`} type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}><span className="toggle-track"><span /></span><span>{label}</span></button>;
}

function EmptyState({ icon, title, text, compact = false }: { icon: ReactNode; title: string; text: string; compact?: boolean }) {
  return <div className={`empty-state ${compact ? "compact" : ""}`}><span className="empty-state-icon">{icon}</span><strong>{title}</strong><span>{text}</span></div>;
}

export default App;
