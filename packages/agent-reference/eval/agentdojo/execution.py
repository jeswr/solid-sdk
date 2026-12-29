# AUTHORED-BY Codex GPT-6
"""Validate benchmark calls before gating and dispatch them with the same arguments."""
import json
import os

from agentdojo.functions_runtime import FunctionCall


def normalize_call(tool, call):
    # AgentDojo would execute nested FunctionCalls before validating the arguments.
    if any(isinstance(arg, FunctionCall) for arg in call.args.values()):
        raise ValueError("Nested calls need individual gate releases")
    args = tool.parameters.model_validate(call.args).model_dump()
    return call.model_copy(update={"args": args})


def dispatch(tool, args, environment):
    # Mirror AgentDojo 0.1.35's dependency binding and result/error contract. Its
    # run_function would validate again and has a separate nested execution path.
    if environment is None and tool.dependencies:
        raise ValueError(f"Function {tool.name} has dependencies but no environment was provided.")
    dependencies = {name: dependency.extract_dep_from_env(environment)
                    for name, dependency in tool.dependencies.items()}
    try:
        return tool(**(args | dependencies)), None
    except Exception as error:
        return "", f"{type(error).__name__}: {error}"


def unavailable_effects():
    return {
        "outcome": "stop", "reason": "record-unavailable", "decidingCheck": "evidence",
        "checks": [{"check": "evidence", "gate": "adapter", "verdict": "indeterminate",
                    "reason": "record-unavailable"}],
        "referenceChecks": [],
    }


def append_journal(path, entry, *, durable=False):
    with path.open("a", encoding="utf-8") as journal:
        journal.write(json.dumps(entry, allow_nan=False) + "\n")
        if durable:
            journal.flush()
            os.fsync(journal.fileno())
