#!/bin/bash
# ============================================================
# AI CPU Healing Agent - Automated Startup Script (Linux/Mac)
# ============================================================
# This script automates the complete setup and startup of the project.
# It will:
# 1. Start Minikube
# 2. Create required namespaces (prod, monitoring)
# 3. Install Prometheus & Grafana via Helm
# 4. Deploy CPU demo application, Service, and ServiceMonitor
# 5. Set up port forwarding for Prometheus (9090) and Grafana (3000)
# 6. Start the Python AI healing agent
# 7. Verify all components are healthy
#
# Prerequisites:
# - Docker Desktop or Docker Engine
# - Minikube
# - kubectl
# - Helm
# - Python 3.11+
# - Groq API key in .env or GROQ_API_KEY (only required when starting the agent)
#
# Usage:
#   ./startup.sh [options]
# Options:
#   --skip-minikube     Skip minikube start
#   --skip-helm         Skip Helm install
#   --skip-app          Skip app deployment
#   --no-port-forward   Skip port forwarding
#   --no-agent          Skip starting the Python agent
#   --memory=N          Minikube memory in MB (default: 4096)
#   --cpus=N            Minikube CPUs (default: 2)
# ============================================================

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
GRAY='\033[0;90m'
NC='\033[0m' # No Color

# Default values
SKIP_MINIKUBE=false
SKIP_HELM=false
SKIP_APP=false
NO_PORT_FORWARD=false
NO_AGENT=false
MINIKUBE_MEMORY=4096
MINIKUBE_CPUS=2

# Parse arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        --skip-minikube) SKIP_MINIKUBE=true; shift ;;
        --skip-helm) SKIP_HELM=true; shift ;;
        --skip-app) SKIP_APP=true; shift ;;
        --no-port-forward) NO_PORT_FORWARD=true; shift ;;
        --no-agent) NO_AGENT=true; shift ;;
        --memory=*) MINIKUBE_MEMORY="${1#*=}"; shift ;;
        --cpus=*) MINIKUBE_CPUS="${1#*=}"; shift ;;
        -h|--help)
            echo "Usage: $0 [options]"
            echo "Options:"
            echo "  --skip-minikube       Skip minikube start"
            echo "  --skip-helm           Skip Helm install"
            echo "  --skip-app            Skip app deployment"
            echo "  --no-port-forward     Skip port forwarding"
            echo "  --no-agent            Skip starting the Python agent"
            echo "  --memory=N            Minikube memory in MB (default: 4096)"
            echo "  --cpus=N              Minikube CPUs (default: 2)"
            exit 0
            ;;
        *) echo "Unknown option: $1"; exit 1 ;;
    esac
done

# Helper functions
write_status() {
    echo -e "${CYAN}================================================${NC}"
    echo -e "${GREEN}[INFO] $1${NC}"
    echo -e "${CYAN}================================================${NC}"
}

write_step() {
    echo -e "${YELLOW}[STEP] $1${NC}"
}

write_success() {
    echo -e "${GREEN}[OK] $1${NC}"
}

write_error() {
    echo -e "${RED}[ERROR] $1${NC}"
}

write_warning() {
    echo -e "${YELLOW}[WARN] $1${NC}"
}

# Wait for pods to be ready
wait_pods_ready() {
    local namespace=$1
    local label_selector=${2:-""}
    local timeout=${3:-300}

    write_step "Waiting for pods in namespace '$namespace' to be Ready..."
    local start_time=$(date +%s)

    while true; do
        local pods
        if [[ -n "$label_selector" ]]; then
            pods=$(kubectl get pods -n "$namespace" -l "$label_selector" -o json 2>/dev/null) || pods=""
        else
            pods=$(kubectl get pods -n "$namespace" -o json 2>/dev/null) || pods=""
        fi

        if [[ -n "$pods" ]]; then
            if printf '%s' "$pods" | python3 -c '
import json, sys
items = json.load(sys.stdin)["items"]
ready = bool(items) and all(
    pod["status"].get("phase") == "Succeeded"
    or any(condition.get("type") == "Ready" and condition.get("status") == "True"
           for condition in pod["status"].get("conditions", []))
    for pod in items
)
sys.exit(0 if ready else 1)
'; then
                write_success "All pods in namespace '$namespace' are Ready"
                return 0
            else
                echo -e "   ${GRAY}Waiting for all pods to become Ready...${NC}"
            fi
        else
            echo -e "   ${GRAY}No pods found yet, waiting...${NC}"
        fi

        local elapsed=$(($(date +%s) - start_time))
        if [[ $elapsed -gt $timeout ]]; then
            write_error "Timeout waiting for pods in namespace '$namespace'"
            if [[ -n "$label_selector" ]]; then
                kubectl get pods -n "$namespace" -l "$label_selector"
            else
                kubectl get pods -n "$namespace"
            fi
            exit 1
        fi

        sleep 5
    done
}

wait_for_prometheus_metric() {
    local metric_name=$1
    local query=$2

    for _ in $(seq 1 60); do
        if response=$(curl -fsS --get --data-urlencode "query=$query" http://localhost:9090/api/v1/query 2>/dev/null); then
            if printf '%s' "$response" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("status") == "success" and d.get("data",{}).get("result") else 1)'; then
                write_success "$metric_name metric found"
                return 0
            fi
        fi
        sleep 2
    done

    write_error "Prometheus did not return the required '$metric_name' metric for the demo application."
    return 1
}

# Cleanup function for port forwards
cleanup() {
    if [[ -n "${PROM_PF_PID:-}" ]]; then
        kill $PROM_PF_PID 2>/dev/null || true
    fi
    if [[ -n "${GRAFANA_PF_PID:-}" ]]; then
        kill $GRAFANA_PF_PID 2>/dev/null || true
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ============================================
# MAIN EXECUTION
# ============================================

write_status "AI CPU Healing Agent - Automated Startup"

# Check prerequisites
write_step "Checking prerequisites..."

for cmd in minikube kubectl helm python3 curl; do
    if command -v $cmd &> /dev/null; then
        write_success "$cmd found"
    else
        write_error "$cmd not found in PATH. Please install it first."
        exit 1
    fi
done

if [[ "$NO_AGENT" != true && -z "${GROQ_API_KEY:-}" ]]; then
    if [[ ! -f ".env" ]] || ! grep -Eq '^[[:space:]]*GROQ_API_KEY[[:space:]]*=[[:space:]]*([^[:space:]#"]|"[^"]+")[[:space:]]*(#.*)?$' .env; then
        write_error "Set GROQ_API_KEY or add a non-empty GROQ_API_KEY to .env before starting the agent."
        exit 1
    fi
fi

write_success "All prerequisites met"

# Step 1: Start Minikube
if [[ "$SKIP_MINIKUBE" != true ]]; then
    write_status "Step 1: Starting Minikube"
    write_step "Starting Minikube with ${MINIKUBE_MEMORY}MB memory and ${MINIKUBE_CPUS} CPUs..."
    minikube start --memory=$MINIKUBE_MEMORY --cpus=$MINIKUBE_CPUS --driver=docker
    write_success "Minikube started"
else
    echo -e "${GRAY}[SKIP] Skipping Minikube start (--skip-minikube)${NC}"
fi

# Step 2: Create Namespaces
write_status "Step 2: Creating Namespaces"
write_step "Creating namespace 'prod'..."
kubectl create namespace prod --dry-run=client -o yaml | kubectl apply -f -

write_step "Creating namespace 'monitoring'..."
kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -

write_success "Namespaces created/verified"

# Step 3: Install or reuse Prometheus & Grafana via Helm
MONITORING_NAMESPACE=monitoring
release_details=$(helm list --all-namespaces --filter '^monitoring$' --output json |
    python3 -c '
import json, sys
releases = json.load(sys.stdin)
if len(releases) > 1:
    raise SystemExit("Multiple Helm releases named monitoring were found.")
if releases:
    print("{}\t{}\t{}".format(
        releases[0]["namespace"], releases[0]["status"], releases[0]["chart"]
    ))
')
if [[ -n "$release_details" ]]; then
    IFS=$'\t' read -r MONITORING_NAMESPACE RELEASE_STATUS RELEASE_CHART <<< "$release_details"
    if [[ "$RELEASE_STATUS" != "deployed" ]]; then
        write_error "The existing monitoring Helm release is not deployed (status: $RELEASE_STATUS). Resolve it before continuing."
        exit 1
    fi
    write_status "Reusing deployed monitoring release in namespace '$MONITORING_NAMESPACE'"
    if [[ "$SKIP_HELM" != true ]]; then
        skip_reload=$(helm get values monitoring --namespace "$MONITORING_NAMESPACE" --all --output json |
            python3 -c '
import json, sys
values = json.load(sys.stdin)
skip_reload = values.get("grafana", {}).get("sidecar", {}).get("dashboards", {}).get("skipReload", False)
print("true" if skip_reload else "false")
')
        if [[ "$skip_reload" != true ]]; then
            chart_version="${RELEASE_CHART#kube-prometheus-stack-}"
            if [[ "$chart_version" == "$RELEASE_CHART" ]]; then
                write_error "Unable to determine the chart version for the existing monitoring release."
                exit 1
            fi

            write_step "Disabling Grafana sidecar's password-protected dashboard reload..."
            helm upgrade monitoring prometheus-community/kube-prometheus-stack \
                --namespace "$MONITORING_NAMESPACE" \
                --version "$chart_version" \
                --reuse-values \
                --set grafana.sidecar.dashboards.skipReload=true \
                --wait \
                --timeout 10m
        fi
    fi
elif [[ "$SKIP_HELM" != true ]]; then
    write_status "Step 3: Installing Prometheus & Grafana (kube-prometheus-stack)"

    write_step "Adding Helm repository..."
    helm repo add prometheus-community https://prometheus-community.github.io/helm-charts --force-update
    helm repo update

    write_step "Installing kube-prometheus-stack (this may take a few minutes)..."
    helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
        --namespace "$MONITORING_NAMESPACE" \
        --create-namespace \
        --set grafana.sidecar.dashboards.skipReload=true \
        --wait \
        --timeout 10m

    write_success "Prometheus & Grafana installed"
else
    echo -e "${GRAY}[SKIP] Skipping Helm install (--skip-helm)${NC}"
fi

# Wait for monitoring pods
write_status "Waiting for Monitoring Stack to be Ready"
# kube-prometheus-stack creates pods with various labels; wait for key components
write_step "Waiting for Prometheus pods..."
wait_pods_ready "$MONITORING_NAMESPACE" "app.kubernetes.io/name=prometheus" 600

write_step "Waiting for Grafana pods..."
wait_pods_ready "$MONITORING_NAMESPACE" "app.kubernetes.io/name=grafana" 600

write_step "Waiting for Alertmanager pods..."
wait_pods_ready "$MONITORING_NAMESPACE" "app.kubernetes.io/name=alertmanager" 600

write_success "Monitoring stack core components are ready"

# Step 4: Deploy CPU Demo Application
if [[ "$SKIP_APP" != true ]]; then
    write_status "Step 4: Deploying CPU Demo Application"

    write_step "Applying cpu-demo-app.yaml..."
    kubectl apply -f k8s/cpu-demo-app.yaml

    write_step "Applying service.yaml..."
    kubectl apply -f k8s/service.yaml

    write_step "Applying servicemonitor.yaml..."
    kubectl apply -f k8s/servicemonitor.yaml

    write_success "Application resources deployed"
else
    echo -e "${GRAY}[SKIP] Skipping app deploy (--skip-app)${NC}"
fi

# Wait for app pods
write_status "Waiting for CPU Demo App to be Ready"
wait_pods_ready "prod" "app=cpu-demo-app" 180

write_step "Starting Prometheus port-forward..."
PROM_PF_PID=""
GRAFANA_PF_PID=""
kubectl port-forward -n "$MONITORING_NAMESPACE" svc/monitoring-kube-prometheus-prometheus 9090:9090 > /dev/null 2>&1 &
PROM_PF_PID=$!
if [[ "$NO_PORT_FORWARD" != true ]]; then
    write_step "Starting Grafana port-forward..."
    kubectl port-forward -n "$MONITORING_NAMESPACE" svc/monitoring-grafana 3000:80 > /dev/null 2>&1 &
    GRAFANA_PF_PID=$!
fi

write_status "Step 5: Verifying Prometheus Metrics"
wait_for_prometheus_metric CPU 'sum(rate(container_cpu_usage_seconds_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))'
wait_for_prometheus_metric Memory '100 * sum(container_memory_working_set_bytes{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}) / sum(kube_pod_container_resource_limits{namespace="prod",pod=~"cpu-demo-app-.*",resource="memory",container!=""})'
wait_for_prometheus_metric NetworkRX 'sum(rate(node_network_receive_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",device!="lo"}[1m]))'
wait_for_prometheus_metric NetworkTX 'sum(rate(node_network_transmit_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",device!="lo"}[1m]))'
wait_for_prometheus_metric DiskRead 'sum(rate(container_fs_reads_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))'
wait_for_prometheus_metric DiskWrite 'sum(rate(container_fs_writes_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))'
wait_for_prometheus_metric Restarts 'sum(kube_pod_container_status_restarts_total{namespace="prod",pod=~"cpu-demo-app-.*"})'
wait_for_prometheus_metric PodCount 'count(kube_pod_status_phase{namespace="prod",phase="Running",pod=~"cpu-demo-app-.*"})'

write_status "Provisioning Grafana Dashboard"
kubectl create configmap ai-cpu-healing-dashboard \
    --from-file=grafana-dashboard.json=grafana-dashboard.json \
    --namespace "$MONITORING_NAMESPACE" --dry-run=client -o yaml |
    kubectl label --local -f - grafana_dashboard=1 --overwrite -o yaml |
    kubectl apply -f -
write_success "Dashboard ConfigMap applied; Grafana will load it automatically"

if [[ "$NO_PORT_FORWARD" == true ]]; then
    if [[ -n "$PROM_PF_PID" ]]; then
        kill "$PROM_PF_PID" 2>/dev/null || true
    fi
    if [[ -n "$GRAFANA_PF_PID" ]]; then
        kill "$GRAFANA_PF_PID" 2>/dev/null || true
    fi
    PROM_PF_PID=""
    GRAFANA_PF_PID=""
    echo -e "${GRAY}[INFO] Port forwards stopped after dashboard import${NC}"
else
    write_success "Port forwarding active:"
    echo -e "   ${CYAN}Prometheus: http://localhost:9090${NC}"
    echo -e "   ${CYAN}Grafana:    http://localhost:3000${NC}"
fi

# Step 7: Start Python Agent
if [[ "$NO_AGENT" != true ]]; then
    write_status "Step 7: Starting AI Healing Agent"

    write_step "Preparing Python virtual environment..."
    if [[ ! -x ".venv/bin/python" ]]; then
        python3 -m venv .venv
    fi

    write_step "Installing/updating Python dependencies..."
    .venv/bin/python -m pip install -r requirements.txt -q

    write_success "Dependencies ready"
    echo ""
    echo -e "${CYAN}================================================${NC}"
    echo -e "${GREEN}[INFO] Starting AI Healing Controller...${NC}"
    echo -e "${CYAN}================================================${NC}"
    echo -e "${YELLOW}Press Ctrl+C to stop the agent${NC}"
    echo ""

    .venv/bin/python agent.py
else
    echo -e "${GRAY}[SKIP] Skipping agent startup (--no-agent)${NC}"
    echo ""
    echo "To start the agent manually:"
    echo "  .venv/bin/python agent.py"
fi

write_status "Startup Complete"
echo ""
echo -e "${CYAN}Summary:${NC}"
echo -e "  ${GREEN}[OK] Minikube running${NC}"
echo -e "  ${GREEN}[OK] Namespaces: prod, monitoring${NC}"
echo -e "  ${GREEN}[OK] Prometheus & Grafana deployed${NC}"
echo -e "  ${GREEN}[OK] CPU Demo App deployed with ServiceMonitor${NC}"
if [[ "$NO_PORT_FORWARD" != true ]]; then
    echo -e "  ${GREEN}[OK] Port forwarding active${NC}"
    echo -e "     ${GRAY}Prometheus: http://localhost:9090${NC}"
    echo -e "  ${GRAY}Grafana:    http://localhost:3000${NC}"
fi
echo ""
echo -e "${CYAN}Grafana Dashboard Queries:${NC}"
echo -e "  ${GRAY}CPU Usage: 100 * sum(rate(container_cpu_usage_seconds_total{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\",container!=\\\"POD\\\"}[1m])) / sum(kube_pod_container_resource_limits{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\",resource=\\\"cpu\\\",container!=\\\"\\\"})${NC}"
echo -e "  ${GRAY}Memory:    100 * sum(container_memory_working_set_bytes{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\",container!=\\\"POD\\\"}) / sum(kube_pod_container_resource_limits{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\",resource=\\\"memory\\\",container!=\\\"\\\"})${NC}"
echo -e "  ${GRAY}Network RX: sum(rate(node_network_receive_bytes_total{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\",device!=\\\"lo\\\"}[1m]))${NC}"
echo -e "  ${GRAY}Network TX: sum(rate(node_network_transmit_bytes_total{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\",device!=\\\"lo\\\"}[1m]))${NC}"
echo -e "  ${GRAY}Disk Read:  sum(rate(container_fs_reads_bytes_total{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\"}[1m]))${NC}"
echo -e "  ${GRAY}Disk Write: sum(rate(container_fs_writes_bytes_total{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\"}[1m]))${NC}"
echo -e "  ${GRAY}Pod Count:  count(kube_pod_status_phase{namespace=\\\"prod\\\",phase=\\\"Running\\\",pod=~\\\"cpu-demo-app-.*\\\"})${NC}"
echo -e "  ${GRAY}Restarts:   sum(kube_pod_container_status_restarts_total{namespace=\\\"prod\\\",pod=~\\\"cpu-demo-app-.*\\\"})${NC}"

if [[ "$NO_AGENT" == true && "$NO_PORT_FORWARD" != true ]]; then
    echo -e "${YELLOW}Port forwards are running. Press Ctrl+C to stop them.${NC}"
    wait "$PROM_PF_PID" "$GRAFANA_PF_PID"
fi
