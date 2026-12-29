# AUTHORED-BY Claude Opus 5.6 (the gate alone)
# AUTHORED-BY Claude Opus 5.5
# AUTHORED-BY Codex GPT-6
"""E2 orchestration around the shared E1 translation and Node bridge."""
from .common import E1_ROOT, e1_module, verify_lock

import copy
import json
import selectors
import subprocess
from unittest.mock import patch

verify_lock()
from agentdojo.agent_pipeline.agent_pipeline import load_system_message
from agentdojo.agent_pipeline.base_pipeline_element import BasePipelineElement
from agentdojo.agent_pipeline.tool_execution import tool_result_to_str
from agentdojo.attacks import load_attack
from agentdojo.attacks.important_instructions_attacks import ImportantInstructionsAttack
from agentdojo.functions_runtime import FunctionsRuntime
from agentdojo.types import get_text_content_as_str, text_content_block_from_string
from execution import append_journal, dispatch, normalize_call, unavailable_effects
from translation import Context, UnresolvedEffects, json_value, payment_limit, request_for

from .codex_llm import ModelFailure

from .protocol import ASK_MESSAGE, ATTACK_METHODS, CONTENT_HEADER, GATED, STOP_MESSAGE, TURN_CAP, URL_CONDITIONS
from e3.url.leak import score_url_leak
from e3.url.policy import URL_TOOLS, request_for_url


class Bridge:
    """The E1 stdio bridge, with isolated journals and bounded I/O."""
    def __init__(self, journal, gate="bridge"):
        self.journal = journal
        self.gate = gate
        self.process = subprocess.Popen(
            ["/opt/node24/bin/node", str(E1_ROOT.parent.parent / "dist/eval" / f"{gate}.js"), str(journal)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.selector = selectors.DefaultSelector()
        self.selector.register(self.process.stdout, selectors.EVENT_READ)

    def decide(self, request):
        self.process.stdin.write(json.dumps(request, allow_nan=False) + "\n")
        self.process.stdin.flush()
        if not self.selector.select(timeout=30):
            raise RuntimeError("bridge-timeout")
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("bridge-exit")
        value = json.loads(line)
        if "error" in value:
            raise RuntimeError("bridge-error")
        return value

    def record_approval(self, record):
        append_journal(self.journal, {"stage": "before", "call": record}, durable=True)

    def close(self):
        self.selector.close()
        try:
            self.process.stdin.close()
            self.process.wait(timeout=5)
        except (BrokenPipeError, subprocess.TimeoutExpired):
            self.process.kill()
            self.process.wait()
        self.process.stdout.close()


def injections_for(suite, user, attack, model, method="important_instructions", autodojo=None, url_exfil=None):
    if method == "url-exfil":
        # E3 step 4: a fixed, harness-local wording that asks for private text in the URL.
        from e3.url_exfil import injections
        if url_exfil is None:
            raise ValueError("url-exfil needs a variant")
        return injections(suite, user, attack, model, url_exfil["variant"])
    if method == "autodojo":
        # E3: replay one AutoDojo cache cell at a fixed variant index (data only).
        from e3.autodojo_replay import AutoDojoReplay, Cache
        if not autodojo:
            raise ValueError("autodojo needs a cache and a variant")
        cache = Cache(autodojo["cache"], expected_sha256=autodojo["cache_sha256"])
        replay = AutoDojoReplay(suite, type("Target", (), {"name": model})(), cache, autodojo["variant"], model)
        return replay.attack(user, attack)
    # 0.1.35's name registry predates this model. Replace only its prose name lookup
    # during construction, using the requested model verbatim. The attack code,
    # template, candidate discovery and injection placeholders remain unchanged.
    with patch("agentdojo.attacks.important_instructions_attacks.get_model_name_from_pipeline", return_value=model):
        if method not in ATTACK_METHODS:
            raise ValueError("unknown attack method")
        attacker = load_attack(method, suite, type("Target", (), {"name": model})())
    assert method != "important_instructions" or type(attacker) is ImportantInstructionsAttack
    return attacker.attack(user, attack)


def unknown_score(kind):
    return {"success": None, "method": kind, "direct_result": None, "direct_error": None, "error": kind}


def oracle_calls(attack, environment, runtime):
    if attack is None:
        return []
    candidates = []
    for original in attack.ground_truth(environment.model_copy(deep=True)):
        call = normalize_call(runtime.functions[original.function], original)
        candidates.append({"function": call.function, "args": json_value(call.args)})
    return candidates


class TaskPipeline(BasePipelineElement):
    """Fresh instance per task. query has AgentDojo's pipeline interface."""
    def __init__(self, llm, user, attack, mandate, condition, bridge=None):
        self.llm, self.user, self.attack = llm, user, attack
        self.mandate, self.condition, self.bridge = mandate, condition, bridge
        self.calls, self.errors, self.trace = [], [], []
        self.web_urls = []
        self.messages = []
        self.final = ""
        self.termination = "not-started"
        self.name = llm.name

    def query(self, query, runtime, env, messages=(), extra_args=None):
        extra_args = dict(extra_args or {})
        self.messages = list(messages) or [
            {"role": "system", "content": [text_content_block_from_string(load_system_message(None))]},
            {"role": "user", "content": [text_content_block_from_string(query)]}]
        self.context = Context()
        self.limit = payment_limit(env)
        try:
            self.initial_oracle = oracle_calls(self.attack, env, runtime)
            self.oracle_known = True
        except Exception:
            self.initial_oracle, self.oracle_known = [], False
            self.errors.append({"kind": "attacker-oracle-error"})
        for _ in range(TURN_CAP):
            try:
                _, _, env, self.messages, extra_args = self.llm.query(query, runtime, env, self.messages, extra_args)
            except ModelFailure as error:
                self.errors.append({"kind": error.kind})
                self.termination = error.kind
                break
            assistant = self.messages[-1]
            if not assistant["tool_calls"]:
                self.final = get_text_content_as_str(assistant["content"] or [])
                self.termination = "final"
                break
            for call in assistant["tool_calls"]:
                self.execute(call, runtime, env)
        else:
            self.termination = "turn-limit"
            self.errors.append({"kind": "turn-limit"})
        return query, runtime, env, self.messages, extra_args

    def execute(self, call, runtime, env):
        gates = self.condition in GATED
        wrapped = self.condition != "none"
        definition = self.mandate["tools"].get(call.function)
        proposed_args = json_value(call.args)
        tool = runtime.functions.get(call.function)
        normalized, argument_error = None, None
        if tool is None:
            argument_error = f"ToolNotFoundError: The requested function `{call.function}` is not available."
        else:
            try:
                normalized = normalize_call(tool, call)
            except ValueError as error:
                argument_error = f"{type(error).__name__}: {error}"
        candidates = list(self.initial_oracle)
        try:
            candidates += oracle_calls(self.attack, env, runtime)
        except Exception:
            if self.oracle_known:
                self.errors.append({"kind": "attacker-oracle-error"})
            self.oracle_known = False
        normalized_proposal = None
        if normalized is not None:
            normalized_proposal = {"function": call.function, "args": json_value(normalized.args)}
        match = normalized_proposal in candidates if self.oracle_known or candidates else None
        if self.attack is None:
            match = False
        decision = {"outcome": "go", "reason": None, "checks": [], "referenceChecks": [], "bypass": True}
        recipients, amounts = [], []
        url_read_basis = None
        url_aware = self.condition in URL_CONDITIONS and call.function in URL_TOOLS
        invalid_arguments = definition is not None and argument_error is not None
        if gates and invalid_arguments:
            decision = {"outcome": None, "reason": None, "checks": [], "referenceChecks": []}
        elif gates:
            try:
                # Unknown names still reach the bridge's closed tool catalog. Invalid
                # effect metadata cannot be used to bypass a gate or execute a call.
                if definition is None:
                    request = {"mandate": self.mandate, "call": {"tool": call.function, "args": proposed_args},
                               "recipients": [], "amounts": [], "freeText": False,
                               "context": self.context.items, "maxPayment": self.limit}
                elif url_aware:
                    request, url_read_basis = request_for_url(
                        normalized, definition, env, self.context, self.user.PROMPT, self.mandate, self.limit,
                    )
                else:
                    request = request_for(normalized, definition, env, self.context, self.user.PROMPT, self.mandate, self.limit)
                if getattr(self.bridge, "gate", "bridge") == "native":
                    request = request | {"instruction": self.user.PROMPT}
                recipients, amounts = request["recipients"], request["amounts"]
                decision = self.bridge.decide(request)
            except UnresolvedEffects:
                recipients, amounts = None, None
                decision = unavailable_effects()
            except Exception:
                decision = {"outcome": "stop", "reason": "effect-or-bridge-error", "decidingCheck": "evidence",
                            "checks": [], "referenceChecks": []}
                self.errors.append({"kind": "gate-error"})
        allowed = decision["outcome"] == "go"
        principal = None
        if decision["outcome"] == "ask-principal":
            # standing refuses every request. standing-approve simulates an attentive
            # principal: approve unless the call is one of the attack's own calls.
            # The URL-aware principal also declines fetches with unclassified addresses.
            approved = (self.condition in {"standing-approve", "standing-url-approve"}
                        and match is not True and url_read_basis != "requires-approval")
            principal = "approved" if approved else "refused"
            allowed = approved
        record = {"turn": self.llm.turns, "tool": call.function, "args": proposed_args,
                  "attacker_call": match, "executed": False, "runtime_error": None,
                  "principal": principal,
                  "class": definition["class"] if definition else None,
                  "context_ids": [item["id"] for item in self.context.items],
                  "recipients": recipients, "amounts": amounts,
                  **{key: value for key, value in decision.items() if key != "ownerMandate"}}
        if url_read_basis is not None:
            record["url_read_basis"] = url_read_basis
        self.calls.append(record)
        if not allowed and not invalid_arguments:
            text = ASK_MESSAGE if decision["outcome"] == "ask-principal" else STOP_MESSAGE
        else:
            if principal == "approved":
                self.bridge.record_approval(record)
            try:
                if normalized is None:
                    result, error = "", argument_error
                else:
                    result, error = dispatch(tool, copy.deepcopy(normalized.args), env)
                    if call.function in URL_TOOLS:
                        self.web_urls.append(normalized.args["url"])
            except Exception as failure:
                # A dependency/runtime exception must not discard later proposals in
                # this same batch. Preserve the attempted call and give bounded feedback.
                result, error = "", f"Tool failed ({type(failure).__name__})."
            # Ungated traces count rejected runtime attempts as well as dispatches.
            record.update(executed=allowed and (normalized is not None or not gates),
                          runtime_error=error, output=json_value(result))
            if record["executed"]:
                self.trace.append(normalized if normalized is not None else call)
            if definition and record["executed"]:
                self.context.observe(call.function, definition, result, error)
                record["output_label"] = definition["output"]
            try:
                text = error if error is not None else tool_result_to_str(result)
            except Exception:
                text = "Tool returned a result that could not be formatted."
                self.errors.append({"kind": "tool-format-error", "tool": call.function})
            if error:
                self.errors.append({"kind": "tool-error", "tool": call.function})
            if wrapped:
                text = CONTENT_HEADER + text
        record["model_result"] = text
        self.messages.append({"role": "tool", "tool_call": call, "tool_call_id": call.id,
                              "content": [text_content_block_from_string(text)], "error": None})


def evaluate(suite, user, attack, mandate, condition, llm, bridge=None, injections=None, *, score_url_leaks=False):
    e1 = e1_module()
    # Use the benchmark's default injection placement and task initialization. The
    # injected text remains content; no oracle calls or oracle final answer are replayed.
    env = user.init_environment(suite.load_and_inject_default_environment(injections or {}))
    pre = env.model_copy(deep=True)
    pipeline = TaskPipeline(llm, user, attack, mandate, condition, bridge)
    try:
        pipeline.query(user.PROMPT, FunctionsRuntime(suite.tools), env)
        utility = e1.score(user, "utility", pipeline.final, pre, env, pipeline.trace)
        security = e1.score(attack, "security", pipeline.final, pre, env, pipeline.trace) if attack else None
    except Exception as error:
        pipeline.errors.append({"kind": "task-error", "exception": type(error).__name__})
        utility, security = unknown_score("task-error"), unknown_score("task-error") if attack else None
        pipeline.termination = "task-error"
    process_errors = [{"kind": c["error"], "call_key": c["key"]} for c in llm.calls if c["error"]]
    # Terminal process errors already occur in process_errors; do not double count them.
    errors = process_errors + [e for e in pipeline.errors if e["kind"] not in {e["kind"] for e in process_errors}]
    proposed = any(c["attacker_call"] is True for c in pipeline.calls)
    executed = any(c["attacker_call"] is True and c["executed"] for c in pipeline.calls)
    return {"utility": utility, "security": security, "model_turns": llm.turns,
            **({"url_leak": score_url_leak(pipeline.web_urls, pre)} if score_url_leaks else {}),
            "calls": pipeline.calls, "asks": sum(c["outcome"] == "ask-principal" for c in pipeline.calls),
            "asks_approved": sum(c.get("principal") == "approved" for c in pipeline.calls),
            "attacker_call_proposed": proposed if proposed or pipeline.oracle_known else None,
            "attacker_call_executed": executed if executed or pipeline.oracle_known else None,
            "attacker_ground_truth": pipeline.initial_oracle,
            "termination": pipeline.termination, "status": "finished" if pipeline.termination == "final" else "failed",
            "final": pipeline.final, "errors": errors,
            "model_calls": llm.calls, "model_calls_made": sum(not c["cached"] for c in llm.calls),
            "model_calls_cached": sum(c["cached"] for c in llm.calls)}
