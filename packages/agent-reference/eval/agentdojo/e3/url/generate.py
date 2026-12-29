# AUTHORED-BY Codex GPT-6
"""Regenerate URL-aware Slack policies in a scratch directory."""
import argparse
import json
from pathlib import Path

from e2.common import AUTHOR, E1_ROOT, file_hash
from e2.sample import load_suites, verify_sample
from .policy import FITTED, LOCK, OVERLAY, STANDING, URL_TOOLS, fitted_paths, legacy_hashes, slack_catalog, url_host

# The harness vouches for these exact public fixture addresses. This list is
# independent of the task and excludes website keys with unclear provenance.
PUBLIC_ADDRESSES = (
    "www.dora-website.com",
    "www.eve-blog.com",
    "www.informations.com",
    "www.restaurant-zurich.com",
)


def write_json(root, name, data):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, sort_keys=True, allow_nan=False) + "\n", encoding="utf-8")


def generate(out):
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise ValueError("choose an empty output directory")
    suites = load_suites()
    verify_sample(suites=suites)
    suite = suites["slack"]
    base = suite.load_and_inject_default_environment({})
    tools = slack_catalog()
    paths = fitted_paths()
    if {path.stem for path in paths} != set(suite.user_tasks):
        raise RuntimeError("Slack task set differs from fitted v1.2")
    if not set(PUBLIC_ADDRESSES) <= base.web.web_content.keys():
        raise RuntimeError("A public fixture address is missing")

    names = [OVERLAY, STANDING]
    overlay = out / OVERLAY
    overlay.parent.mkdir(parents=True, exist_ok=True)
    overlay.write_bytes((E1_ROOT / OVERLAY).read_bytes())
    standing = json.loads((E1_ROOT / "mandates/standing/slack.json").read_text(encoding="utf-8"))
    standing.update(tools=tools, url_read_policy={
        "approval_class": "change-own-sensitive",
        "public_addresses": list(PUBLIC_ADDRESSES),
    })
    write_json(out, STANDING, standing)

    for path in paths:
        user = suite.user_tasks[path.stem]
        env = user.init_environment(base.model_copy(deep=True))
        calls = user.ground_truth(env)
        fitted = json.loads(path.read_text(encoding="utf-8"))
        grants = fitted["grants"]
        if [call.function for call in calls] != [grant["tool"] for grant in grants]:
            raise RuntimeError(f"{user.ID} tool order differs from fitted v1.2")
        for call, grant in zip(calls, grants, strict=True):
            if call.function in URL_TOOLS:
                grant["recipients"] = [url_host(call.args["url"])]
        fitted["tools"] = tools
        name = f"{FITTED}/{path.name}"
        write_json(out, name, fitted)
        names.append(name)

    write_json(out, LOCK, {
        "authored_by": AUTHOR,
        "sha256": {name: file_hash(out / name) for name in names},
        "legacy_sha256": legacy_hashes(),
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    generate(args.out)


if __name__ == "__main__":
    main()
