import re


_ACTIONS = {
    "DO_NOTHING",
    "INCREASE_CPU_LIMIT",
    "SCALE_DEPLOYMENT",
    "RESTART_DEPLOYMENT",
}


def parse_action(response):
    """Return one explicitly declared, supported action from the LLM response."""
    action_lines = re.findall(r"^ACTION:\s*([A-Z_]+)\s*$", response, re.MULTILINE)
    if len(action_lines) != 1 or action_lines[0] not in _ACTIONS:
        raise ValueError("LLM response must contain exactly one valid ACTION line")
    return action_lines[0]
