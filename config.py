import os
from dotenv import load_dotenv

load_dotenv()

PROMETHEUS_URL = "http://localhost:9090"

NAMESPACE = "prod"

DEPLOYMENT_NAME = "cpu-demo-app"

CHECK_INTERVAL = 30

# Groq provides an OpenAI-compatible API.
BASE_URL = "https://api.groq.com/openai/v1"

API_KEY = os.getenv("GROQ_API_KEY", "")

MODEL = "openai/gpt-oss-120b"