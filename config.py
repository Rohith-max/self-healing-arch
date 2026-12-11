import os
from dotenv import load_dotenv

load_dotenv()

PROMETHEUS_URL = os.getenv("PROMETHEUS_URL", "http://localhost:9090")

NAMESPACE = os.getenv("K8S_NAMESPACE", "prod")

DEPLOYMENT_NAME = os.getenv("K8S_DEPLOYMENT_NAME", "cpu-demo-app")

CHECK_INTERVAL = int(os.getenv("CHECK_INTERVAL", "30"))

# Groq provides an OpenAI-compatible API.
BASE_URL = os.getenv("LLM_BASE_URL", "https://api.groq.com/openai/v1")

API_KEY = os.getenv("GROQ_API_KEY", "")

MODEL = os.getenv("LLM_MODEL", "openai/gpt-oss-120b")