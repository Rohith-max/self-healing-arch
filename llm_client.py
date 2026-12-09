import sys
import os
from openai import OpenAI

_USE_COLOR = sys.stdout.isatty() and os.getenv("NO_COLOR") is None
_REASONING_COLOR = "\033[90m" if _USE_COLOR else ""
_RESET_COLOR = "\033[0m" if _USE_COLOR else ""

from config import (
    BASE_URL,
    API_KEY,
    MODEL
)

client = OpenAI(
    base_url=BASE_URL,
    api_key=API_KEY,
    timeout=30,
    max_retries=0
)


def ask_llm(prompt):

    completion = client.chat.completions.create(
        model=MODEL,
        messages=[
            {
                "role": "user",
                "content": prompt
            }
        ],
        temperature=1,
        top_p=1,
        max_tokens=16384,
        seed=42,
        stream=True
    )

    response_text = ""
    for chunk in completion:
        if not getattr(chunk, "choices", None):
            continue
        if len(chunk.choices) == 0 or getattr(chunk.choices[0], "delta", None) is None:
            continue
        delta = chunk.choices[0].delta
        if getattr(delta, "content", None) is not None:
            print(delta.content, end="", flush=True)
            response_text += delta.content

    print()  # newline after streaming finishes
    return response_text