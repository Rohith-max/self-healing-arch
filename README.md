# 🚀 AI Multi-Metric Healing Agent for Kubernetes

### Agentic AI + Prometheus + Grafana + Groq + Kubernetes Python Client

> Part of the **Agentic AI for DevOps Series**

This project demonstrates an AI-powered Kubernetes controller that continuously monitors **multiple metrics** (CPU, Memory, Network, Disk, GPU, Pod Restarts) using Prometheus, consults an LLM using the OpenAI SDK (via Groq), and automatically decides the best remediation action.

---

# 🎯 Problem Statement

Traditional Kubernetes autoscaling relies on static thresholds (usually just CPU).

In real-world environments:

* CPU usage changes dynamically
* Memory pressure can cause OOM kills
* Network/Disk I/O bottlenecks affect performance
* GPU saturation requires different scaling strategies
* Pod restarts indicate instability
* Fixed scaling rules are often insufficient

This project demonstrates how an AI Agent can act as an SRE decision engine and determine the best remediation action based on **comprehensive multi-metric analysis**.

---

# 🧠 Solution

The AI Agent:

✅ Reads **multi-dimensional metrics** from Prometheus (CPU, Memory, Network, Disk, GPU, Restarts)

✅ Uses Groq through its OpenAI-compatible API (Llama 3.3 70B / GPT-OSS-120B)

✅ Uses LLM reasoning with priority-based decision rules

✅ Takes actions using Kubernetes Python Client:
   - **SCALE_DEPLOYMENT** - Add replicas for high load
   - **INCREASE_CPU_LIMIT** - Increase resource limits for moderate pressure
   - **RESTART_DEPLOYMENT** - Rolling restart for instability/I/O anomalies
   - **DO_NOTHING** - Cluster healthy

---

# 🏗 Architecture Diagram

```mermaid
flowchart TD

    A[CPU Demo Application]
    B[Prometheus Metrics]
    C[AI Multi-Metric Healing Controller]
    D[OpenAI SDK / Groq]
    E[Kubernetes Python Client]
    F[Grafana Dashboard]

    A --> B
    B --> C
    C --> D
    C --> E
    E --> A
    B --> F
```

---

# 🔄 Decision Workflow

```mermaid
flowchart TD

    A[Collect All Metrics] --> B{Priority 1: Restarts > 5?}
    B -->|Yes| C[RESTART_DEPLOYMENT]
    B -->|No| D{Priority 2: CPU>90% or Mem>90%?}
    D -->|Yes| E[SCALE_DEPLOYMENT]
    D -->|No| F{Priority 3: CPU>80% or Mem>80%?}
    F -->|Yes| G[SCALE_DEPLOYMENT]
    F -->|No| H{Priority 4: CPU 60-80% or Mem 60-80%?}
    H -->|Yes| I[INCREASE_CPU_LIMIT]
    H -->|No| J{Priority 5: GPU>80%?}
    J -->|Yes| K[SCALE_DEPLOYMENT]
    J -->|No| L{Priority 6: High Net/Disk I/O + Low CPU?}
    L -->|Yes| M[RESTART_DEPLOYMENT]
    L -->|No| N[DO_NOTHING]
```

---

# 🛠 Tech Stack

| Component                | Purpose                 |
| ------------------------ | ----------------------- |
| Kubernetes               | Container orchestration |
| Python 3.11+             | Controller logic        |
| Prometheus               | Metrics collection      |
| Grafana                  | Visualization           |
| Groq                    | LLM inference API       |
| OpenAI SDK              | Groq API client         |
| Llama 3.3 70B / GPT-OSS | AI reasoning engine     |
| Kubernetes Python Client | Cluster automation      |
| Minikube                 | Local Kubernetes        |
| Helm                     | Package management      |

---

# 📁 Project Structure

```bash
ai-cpu-healing-agent/
│
├── agent.py                    # Main controller loop
├── config.py                   # Configuration (Prometheus, Groq, K8s)
├── llm_client.py               # Groq/OpenAI API client
├── prometheus_client.py        # Multi-metric Prometheus queries
├── k8s_controller.py           # K8s actions (scale, limit, restart)
├── dashboard_api.py            # Local API shared with the desktop dashboard
├── startup.ps1                 # Windows startup automation
├── startup.sh                  # Linux/Mac startup automation
├── grafana-dashboard.json      # Pre-built Grafana dashboard
├── requirements.txt            # Python dependencies
├── desktop/                    # Electron + React monitoring and control center
│
├── prompts/
│   └── cpu_healing_prompt.txt  # AI decision prompt with rules
│
├── k8s/
│   ├── cpu-demo-app.yaml       # CPU demo with per-pod network exporter
│   ├── service.yaml            # Metrics exporter Service
│   └── servicemonitor.yaml     # Prometheus ServiceMonitor
│
├── .env                        # Groq API key (create this)
│
└── README.md                   # This file
```

---

# 🚀 Quick Start (Automated)

## Windows (PowerShell)

```powershell
# Full automated startup
.\startup.ps1

# With options
.\startup.ps1 -SkipMinikubeStart -NoPortForward
.\startup.ps1 -MinikubeMemory 8192 -MinikubeCpus 4
```

## Linux/Mac (Bash)

```bash
# Make executable
chmod +x startup.sh

# Full automated startup
./startup.sh

# With options
./startup.sh --skip-minikube --no-port-forward
./startup.sh --memory=8192 --cpus=4
```

### Startup Script Options

| Option | Description |
|--------|-------------|
| `--skip-minikube` / `-SkipMinikubeStart` | Skip minikube start (if already running) |
| `--skip-helm` / `-SkipHelmInstall` | Skip Prometheus/Grafana Helm install |
| `--skip-app` / `-SkipAppDeploy` | Skip CPU demo app deployment |
| `--no-port-forward` / `-NoPortForward` | Stop temporary forwards after metrics verification and dashboard import |
| `--no-agent` / `-NoAgent` | Skip starting the Python agent |
| `--memory=N` / `-MinikubeMemory` | Minikube memory in MB (default: 4096) |
| `--cpus=N` / `-MinikubeCpus` | Minikube CPUs (default: 2) |

The scripts create the Python virtual environment and install dependencies when starting the agent. They verify CPU, memory, network, disk, restart, and pod-count metrics, then provision `grafana-dashboard.json` through Grafana's dashboard sidecar without Grafana API credentials. The sidecar's authenticated reload request is disabled; Grafana discovers the file through its normal provisioning poll. Before installing, the scripts check for a deployed Helm release named `monitoring` and reuse its namespace, avoiding ownership conflicts with an existing stack. They preserve the installed chart version when updating this sidecar setting. Set `GROQ_API_KEY` in `.env` or the environment before starting the agent; this is not needed with `--no-agent` / `-NoAgent`. When port forwarding is enabled, Prometheus and Grafana remain available at ports 9090 and 3000 until the script or agent is stopped. With `--no-agent`, the Bash script stays active so those forwards remain available; press Ctrl+C to stop them.

---

# 🖥 Desktop Dashboard and CLI

The Electron dashboard is a first-class companion to the Python CLI; neither replaces the other. Both operate the same Prometheus metrics and Kubernetes healing controller. Use the CLI for terminal-first workflows and the desktop app for live charts, pod inspection, bounded manual controls, agent lifecycle/logs, and persistent visual/safety customization.

The desktop includes an Overview, Metrics Explorer, Workload Management, AI Agent, and Settings views. Settings allow a custom Prometheus URL, namespace and deployment, refresh/agent intervals, LLM-compatible endpoint and model, warning thresholds, visible metrics, theme/density, maximum manual replicas, and maximum manual CPU limit. Manual restarts require confirmation; dashboard scaling and CPU updates enforce the configured bounds. API keys are handled separately from settings and encrypted with Electron's OS-backed secure storage when available.

## Run the desktop app (development)

Install Node.js 22.12+ and npm for the desktop workflow. Start the cluster and monitoring stack using the automated startup script, with CLI agent startup disabled:

**Windows (PowerShell):**

```powershell
.\startup.ps1 -SkipMinikubeStart -NoAgent
Push-Location desktop
npm install
npm run dev
Pop-Location
```

**Linux/macOS:**

```bash
./startup.sh --skip-minikube --no-agent
cd desktop
npm install
npm run dev
```

The desktop starts its local Python API automatically and selects the repository virtual environment when present. If dependencies are not installed yet, create/activate a Python 3.11+ environment and run `python -m pip install -r requirements.txt`. The desktop backend requires the same kubeconfig/cluster access and Prometheus port-forward as the CLI. Configure the Groq API key in desktop Settings to enable the AI agent; the CLI continues to use `.env` or `GROQ_API_KEY`.

The local API binds only to loopback and uses a per-launch session token. Dashboard preferences are stored in the user's application settings directory; the API key is stored separately and is never written to that JSON file.

## Build a desktop installer

From `desktop/`, install Node.js 22.12+ dependencies and run the platform build:

```bash
npm install
npm run package:win
# or: npm run package:mac
# or: npm run package:linux
```

Packaged apps include the Python backend source and require Python 3.11+ plus access to a configured Kubernetes cluster. On first launch, if the selected Python interpreter is missing backend packages, the app offers to install `requirements.txt` into a private environment under Local AppData on Windows (the app's user-data directory elsewhere). It removes incomplete environments from earlier setup attempts before retrying. Set `K8S_HEALING_PYTHON` to choose a specific interpreter; the startup error dialog includes the manual install command if setup is cancelled or fails. The existing CLI remains available with `python agent.py` regardless of whether Electron is installed.

---

# 🚀 Manual Step-by-Step Setup

If you prefer manual setup or need to customize:

## Prerequisites

Install:
- Docker Desktop / Docker Engine
- Minikube
- kubectl
- Helm
- Python 3.11+
- Groq API key (required only when starting the agent)

---

## 🚀 Step 1 - Install kubectl

**Ubuntu/Linux:**
```bash
curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
chmod +x kubectl
sudo mv kubectl /usr/local/bin/
```

**Windows (PowerShell):**
```powershell
curl -LO "https://dl.k8s.io/release/v1.28.0/bin/windows/amd64/kubectl.exe"
# Move to PATH location
```

**macOS:**
```bash
brew install kubectl
```

Verify:
```bash
kubectl version --client
```

---

## 🚀 Step 2 - Install Helm

**Ubuntu/Linux:**
```bash
curl https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
```

**Windows:**
```powershell
choco install kubernetes-helm
# or
scoop install helm
```

**macOS:**
```bash
brew install helm
```

Verify:
```bash
helm version
```

---

## 🚀 Step 3 - Start Minikube

```bash
minikube start --memory=4096 --cpus=2 --driver=docker
```

Verify:
```bash
kubectl get nodes
```

---

## 🚀 Step 4 - Create Namespaces

```bash
kubectl create namespace prod
kubectl create namespace monitoring
```

---

## 🚀 Step 5 - Install Prometheus & Grafana

Add Helm Repository:
```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
```

Install kube-prometheus-stack:
```bash
helm install monitoring prometheus-community/kube-prometheus-stack \
    --namespace monitoring \
    --create-namespace \
    --wait \
    --timeout 10m
```

Only run the install command if `helm list --all-namespaces --filter '^monitoring$'` shows no deployed release. If one already exists, use its namespace for the subsequent pod, Service, Secret, and port-forward commands instead of installing a second release.

Verify:
```bash
kubectl get pods -n monitoring
```

Wait until all pods become `Running` (may take 3-5 minutes).

---

## 🚀 Step 6 - Access Grafana

```bash
kubectl port-forward -n monitoring svc/monitoring-grafana 3000:80
```

Open: **http://localhost:3000**

Grafana's initial admin password is stored in the `monitoring-grafana` Kubernetes Secret. To retrieve it manually:
```
Username: admin
kubectl get secret monitoring-grafana -n monitoring -o jsonpath="{.data.admin-password}" | base64 --decode
```

---

## 🚀 Step 7 - Configure Groq

Create a key at https://console.groq.com/keys and add it to `.env`:

```env
GROQ_API_KEY="gsk_your_key_here"
```

---

## 🚀 Step 8 - Create Python Virtual Environment

```bash
python3 -m venv .venv
source .venv/bin/activate  # Linux/macOS
# .venv\Scripts\Activate.ps1  # Windows PowerShell
```

---

## 🚀 Step 9 - Install Dependencies

```bash
pip install -r requirements.txt
```

---

## 🚀 Step 10 - Deploy CPU Demo Application

```bash
kubectl apply -f k8s/cpu-demo-app.yaml
```

Verify:
```bash
kubectl get pods -n prod
```

---

## 🚀 Step 11 - Deploy Service

```bash
kubectl apply -f k8s/service.yaml
```

---

## 🚀 Step 12 - Deploy ServiceMonitor

```bash
kubectl apply -f k8s/servicemonitor.yaml
```

---

## 🚀 Step 13 - Verify Metrics in Prometheus

Port Forward Prometheus:
```bash
kubectl port-forward -n monitoring svc/monitoring-kube-prometheus-prometheus 9090:9090
```

Open: **http://localhost:9090**

Test queries:
```promql
# CPU Usage
container_cpu_usage_seconds_total

# Memory Usage
container_memory_working_set_bytes

# Per-pod Network (provided by the demo pod's node-exporter sidecar)
node_network_receive_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*"}
node_network_transmit_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*"}

# Disk I/O
container_fs_reads_bytes_total
container_fs_writes_bytes_total
```

---

## 🚀 Step 14 - Import Grafana Dashboard

1. Open Grafana (http://localhost:3000)
2. Go to **Dashboards → Import**
3. Upload `grafana-dashboard.json` from this project
4. Select the Prometheus datasource created by kube-prometheus-stack
5. Click **Import**

The automated startup scripts provision this dashboard after Grafana is ready through a labeled ConfigMap, avoiding an authenticated Grafana API import.

---

## 🚀 Step 15 - Start AI Healing Agent

```bash
# Activate venv if not already
source .venv/bin/activate  # Linux/macOS
# .venv\Scripts\Activate.ps1  # Windows

# Run the agent
python agent.py
```

The agent will:
- Collect all metrics every 30 seconds (configurable in `config.py`)
- Consult the LLM for decisions
- Execute remediation actions automatically
- Log all decisions and actions

Press `Ctrl+C` to stop.

---

# 📊 Grafana Dashboard Queries

The `grafana-dashboard.json` includes these panels. You can also use these queries manually:

## CPU Utilization (%)
```promql
100 * sum(rate(container_cpu_usage_seconds_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m])) / sum(kube_pod_container_resource_limits{namespace="prod",pod=~"cpu-demo-app-.*",resource="cpu",container!=""})
```

## Memory Utilization (%)
```promql
100 * sum(container_memory_working_set_bytes{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}) / sum(kube_pod_container_resource_limits{namespace="prod",pod=~"cpu-demo-app-.*",resource="memory",container!=""})
```

## Network RX (bytes/sec)
```promql
sum(rate(node_network_receive_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",device!="lo"}[1m]))
```

## Network TX (bytes/sec)
```promql
sum(rate(node_network_transmit_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",device!="lo"}[1m]))
```

## Disk Read (bytes/sec)
```promql
sum(rate(container_fs_reads_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))
```

## Disk Write (bytes/sec)
```promql
sum(rate(container_fs_writes_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))
```

## Pod Count
```promql
count(kube_pod_status_phase{namespace="prod",phase="Running",pod=~"cpu-demo-app-.*"})
```

## Pod Restart Count
```promql
sum(kube_pod_container_status_restarts_total{namespace="prod",pod=~"cpu-demo-app-.*"})
```

## GPU Utilization (if DCGM available)
```promql
avg(DCGM_FI_DEV_GPU_UTIL{namespace="prod",pod=~"cpu-demo-app-.*"})
```

GPU metrics are optional and will be unavailable on a standard Minikube cluster unless NVIDIA GPUs and DCGM Exporter are installed and configured.

## Desired Replicas
```promql
kube_deployment_spec_replicas{namespace="prod",deployment="cpu-demo-app"}
```

## Resource Limits per Pod
```promql
kube_pod_container_resource_limits{namespace="prod",pod=~"cpu-demo-app-.*",resource="cpu"}
kube_pod_container_resource_limits{namespace="prod",pod=~"cpu-demo-app-.*",resource="memory"}
```

---

# 🤖 AI Decision Logic Details

The agent evaluates metrics in **priority order**:

| Priority | Condition | Action | Reason |
|----------|-----------|--------|--------|
| 1 | Pod Restarts > 5 | RESTART_DEPLOYMENT | High restart count = instability |
| 2 | CPU > 90% OR Memory > 90% | SCALE_DEPLOYMENT | Resource saturation |
| 3 | CPU > 80% OR Memory > 80% | SCALE_DEPLOYMENT | High resource pressure |
| 4 | CPU 60-80% OR Memory 60-80% | INCREASE_CPU_LIMIT | Moderate pressure |
| 5 | GPU > 80% (if available) | SCALE_DEPLOYMENT | GPU saturation |
| 6 | High Net/Disk I/O + Low CPU | RESTART_DEPLOYMENT | Stuck process / I/O bottleneck |
| 7 | All healthy | DO_NOTHING | Normal operation |

The agent skips AI decisions when CPU, memory, or restart metrics are unavailable, and rejects malformed or unsupported action responses instead of executing a fallback action.

---

# ⚙️ Configuration

Edit `config.py` to customize:

```python
PROMETHEUS_URL = "http://localhost:9090"
NAMESPACE = "prod"
DEPLOYMENT_NAME = "cpu-demo-app"
CHECK_INTERVAL = 30  # seconds between checks

# Groq API (OpenAI-compatible)
BASE_URL = "https://api.groq.com/openai/v1"
API_KEY = os.getenv("GROQ_API_KEY", "")
MODEL = "openai/gpt-oss-120b"  # or "llama-3.3-70b-versatile"
```

---

# 🧪 Testing the Agent

To test different scenarios:

1. **High CPU**: The demo app runs `yes > /dev/null` which maxes CPU
2. **High Memory**: Run a memory load generator in the pod; the demo containers have explicit memory limits so utilization is reported
3. **Pod Restarts**: Delete a pod manually: `kubectl delete pod -n prod -l app=cpu-demo-app`
4. **Network/Disk**: Generate traffic or disk I/O in the pod; the network exporter reports per-pod interface counters

Watch the agent logs and Grafana dashboard to see decisions in real-time.

---

# 💡 Key Learning

This project demonstrates:
- **Multi-metric observability** for intelligent autoscaling
- **LLM-as-SRE** pattern for complex decision-making
- **Priority-based rules** that mimic human operator reasoning
- **GitOps-friendly** declarative K8s resources
- **Groq's OpenAI-compatible API** for fast, cheap LLM inference

---

# ⭐ Support

If you found this project useful:

⭐ Star the repository

🎥 Subscribe to the YouTube channel

💬 Share feedback and suggestions

---

# 👨‍💻 Author

Final Year Student | Kubernetes | AWS | AI for DevOps | Platform Engineering

---

# 📜 License

MIT License