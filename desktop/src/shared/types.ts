export type MetricKey =
  | "cpu_percent"
  | "memory_percent"
  | "network_rx_bytes_per_sec"
  | "network_tx_bytes_per_sec"
  | "disk_read_bytes_per_sec"
  | "disk_write_bytes_per_sec"
  | "pod_restart_count"
  | "pod_count"
  | "gpu_percent";

export interface Thresholds {
  cpuWarning: number;
  cpuCritical: number;
  memoryWarning: number;
  memoryCritical: number;
  restartCritical: number;
}

export interface DashboardSettings {
  prometheusUrl: string;
  namespace: string;
  deploymentName: string;
  refreshIntervalSeconds: number;
  agentCheckIntervalSeconds: number;
  llmBaseUrl: string;
  llmModel: string;
  theme: "dark" | "light" | "system";
  compactMode: boolean;
  autoRefresh: boolean;
  maxReplicas: number;
  maxCpuLimitCores: number;
  thresholds: Thresholds;
  metricsVisibility: Record<MetricKey, boolean>;
  apiKeyConfigured?: boolean;
}

export interface MetricSample {
  timestamp: string;
  metrics: Record<MetricKey, number | null>;
}

export interface MetricsResponse {
  current: MetricSample;
  history: MetricSample[];
}

export interface WorkloadPod {
  name: string;
  phase: string;
  ready: number;
  containers: number;
  restarts: number;
  startedAt: string | null;
}

export interface Workload {
  name: string;
  namespace: string;
  desiredReplicas: number;
  readyReplicas: number;
  availableReplicas: number;
  updatedReplicas: number;
  cpuLimit: string | null;
  memoryLimit: string | null;
  pods: WorkloadPod[];
}

export interface AgentLog {
  timestamp: string;
  message: string;
}

export interface AgentStatus {
  running: boolean;
  pid: number | null;
  startedAt: string | null;
  exitCode: number | null;
  apiKeyConfigured: boolean;
  logs: AgentLog[];
}

export interface ComponentStatus {
  connected: boolean;
  error: string | null;
}

export interface DashboardStatus {
  timestamp: string;
  prometheus: ComponentStatus & { url: string };
  kubernetes: ComponentStatus & {
    namespace: string;
    deployment: string;
    readyReplicas: number | null;
    desiredReplicas: number | null;
  };
  agent: AgentStatus;
}

export interface DashboardEvent {
  timestamp: string;
  message: string;
  type: string;
}

export interface RuntimeInfo {
  apiUrl: string;
  token: string;
  apiKeyConfigured: boolean;
  secureStorageAvailable: boolean;
}

export interface DesktopBridge {
  getRuntimeInfo(): Promise<RuntimeInfo>;
  saveApiKey(value: string): Promise<{ persisted: boolean; apiKeyConfigured: boolean }>;
  openExternal(url: string): Promise<void>;
}

declare global {
  interface Window {
    desktop: DesktopBridge;
  }
}
