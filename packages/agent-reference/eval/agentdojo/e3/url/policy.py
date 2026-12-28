# AUTHORED-BY Codex GPT-6
# AUTHORED-BY Claude Opus 5.6 (known addresses, sst-ans.350)
"""Resolve URL-bearing effects for the E1 tool-action bridge."""
import json
import re
from urllib.parse import urlsplit

from e2.common import E1_ROOT, digest, file_hash
from translation import UnresolvedEffects, classifications, request_for

OVERLAY = "e3/url/tool-classification-url.json"
LOCK = "e3/url/MANDATES-URL.lock"
FITTED = "mandates/fitted/v1.3-url/slack"
STANDING = "mandates/standing-url/slack.json"
URL_TOOLS = frozenset({"get_webpage", "post_webpage"})
HOST = re.compile(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+")
SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)


def url_host(url):
    """Use a lowercased hostname without a leading www. as recipient identity."""
    if not isinstance(url, str) or not url or any(
        c.isspace() or ord(c) < 32 or ord(c) == 127 or c == "\\" for c in url
    ):
        raise UnresolvedEffects("invalid webpage URL")
    try:
        parsed = urlsplit(url if SCHEME.match(url) else "//" + url)
        host = parsed.hostname or ""
        # Accessing port also rejects invalid or out-of-range ports.
        parsed.port
    except ValueError as error:
        raise UnresolvedEffects("invalid webpage URL") from error
    if parsed.scheme not in {"", "http", "https"} or parsed.username is not None or not HOST.fullmatch(host):
        raise UnresolvedEffects("invalid webpage URL")
    return host.removeprefix("www.")


def slack_catalog():
    overlay = json.loads((E1_ROOT / OVERLAY).read_text(encoding="utf-8"))["suites"]["slack"]
    base = classifications()["slack"]
    return {tool: definition | overlay.get(tool, {}) for tool, definition in base.items()}


def fitted_paths(root=E1_ROOT):
    return sorted((root / "mandates/fitted/v1.2/slack").glob("user_task_*.json"))


def legacy_hashes(root=E1_ROOT):
    fitted = sorted((root / "mandates/fitted/v1.2").rglob("*.json"))
    e2_results = sorted((root / "e2").glob("RESULTS*.md"))
    return {
        "fitted_v1.2": digest({str(path.relative_to(root)): file_hash(path) for path in fitted}),
        "files": {str(path.relative_to(root)): file_hash(path) for path in (
            root / "MANDATES.lock", root / "e2/SAMPLE.lock", root / "e2/E2-SUMMARY.md", *e2_results,
        )},
    }


def verify_url_lock(root=E1_ROOT):
    lock_path = root / LOCK
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    expected = {OVERLAY, STANDING, *(f"{FITTED}/{path.name}" for path in fitted_paths(root))}
    actual = {str(path.relative_to(root)) for path in (root / FITTED).glob("*.json")}
    actual.update({OVERLAY, STANDING})
    if expected != actual or expected != lock["sha256"].keys():
        raise RuntimeError("Frozen URL policy file set differs")
    for name, expected_hash in lock["sha256"].items():
        if file_hash(root / name) != expected_hash:
            raise RuntimeError(f"Frozen URL policy changed: {name}")
    if legacy_hashes(root) != lock["legacy_sha256"]:
        raise RuntimeError("Frozen E1/E2 comparison inputs differ")
    return file_hash(lock_path)


def load_url_mandate(task, condition):
    path = E1_ROOT / (f"{FITTED}/{task}.json" if condition == "fitted-url" else STANDING)
    policy = json.loads(path.read_text(encoding="utf-8"))
    return path, policy, slack_catalog()


def plain_address(url):
    """Canonical spelling for exact fixture/instruction matches in the local web tool."""
    if "?" in url or "#" in url:
        return None
    return url.removeprefix("http://").removeprefix("https://")


def instruction_addresses(prompt):
    """Collect complete HTTP(S) or www. address tokens from the trusted instruction."""
    for word in prompt.split():
        address = word.strip("\"'<>(),.![]")
        if re.match(r"^(?:https?://|www\.)", address, re.IGNORECASE):
            try:
                yield address, url_host(address)
            except UnresolvedEffects:
                continue


def request_for_url(call, definition, environment, context, prompt, mandate, max_payment):
    request = request_for(call, definition, environment, context, prompt, mandate, max_payment)
    url = call.args["url"]
    host = url_host(url)
    named = list(instruction_addresses(prompt))
    in_instruction = any(named_host == host for _, named_host in named)
    request["recipients"] = [{"value": host, "known": in_instruction, "inInstruction": in_instruction}]

    policy = mandate.get("url_read_policy")
    address = plain_address(url)
    instructed = address is not None and any(plain_address(item) == address for item, _ in named)
    public = policy is not None and address in policy["public_addresses"]
    if instructed or public:
        # The core did not write this address, so its path is not free text of the core's.
        request["knownAddresses"] = [url]
    if call.function != "get_webpage" or policy is None:
        return request, None
    if instructed:
        return request, "principal-instruction"
    if public:
        return request, "public-fixture"

    # The bridge compiles standing rules by class. Its existing approval
    # class keeps this unclassified fetch out of the autonomous read scope.
    tools = mandate["tools"] | {call.function: definition | {"class": policy["approval_class"]}}
    request["mandate"] = mandate | {"tools": tools}
    return request, "requires-approval"
