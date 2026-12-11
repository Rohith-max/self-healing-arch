import type {
  AgentStatus,
  DashboardEvent,
  DashboardSettings,
  DashboardStatus,
  MetricsResponse,
  RuntimeInfo,
  Workload,
} from "../shared/types";

let runtimePromise: Promise<RuntimeInfo> | undefined;

function getRuntime(): Promise<RuntimeInfo> {
  runtimePromise ??= window.desktop.getRuntimeInfo();
  return runtimePromise;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const runtime = await getRuntime();
  const response = await fetch(`${runtime.apiUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Dashboard-Token": runtime.token,
      ...init.headers,
    },
  });
  const payload = (await response.json()) as T | { error?: string };
  if (!response.ok) {
    const message =
      typeof payload === "object" && payload !== null && "error" in payload
        ? payload.error
        : undefined;
    throw new Error(message || `Dashboard service request failed (${response.status}).`);
  }
  return payload as T;
}

export const dashboardApi = {
  getSettings: () => request<DashboardSettings>("/api/settings"),
  saveSettings: (settings: Partial<DashboardSettings>) =>
    request<DashboardSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  getMetrics: () => request<MetricsResponse>("/api/metrics"),
  getStatus: () => request<DashboardStatus>("/api/status"),
  getWorkload: () => request<Workload>("/api/workload"),
  getAgent: () => request<AgentStatus>("/api/agent"),
  controlAgent: (action: "start" | "stop") =>
    request<AgentStatus>("/api/agent", {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
  runAction: (action: Record<string, unknown>) =>
    request<{ success: boolean; message: string }>("/api/actions", {
      method: "POST",
      body: JSON.stringify(action),
    }),
  getEvents: () => request<DashboardEvent[]>("/api/events"),
  saveApiKey: (apiKey: string) => window.desktop.saveApiKey(apiKey),
};
