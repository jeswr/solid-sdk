# AUTHORED-BY Claude Opus 5.6
"""Removes one check at a time and reports whether the tests notice. Usage: python3 mutate.py

Three groups of changed programs:
- every `if` in reader.py, checker.py and jcs.py that leads to a refusal, made never true;
- each alternative of such an `if` and of each `return ... or ...` alone, taken out;
- a list written by hand: the changes of the review of 24 December 2026 where they still apply, and
  checks that are not an `if`.
"""

import ast
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from os import cpu_count
from pathlib import Path

HERE = Path(__file__).resolve().parent
FILES = ("reader.py", "checker.py", "jcs.py")
BY_HAND = [
    ("checker.py", 'Ed25519PublicKey.from_public_bytes(binding["raw"]).verify(signature, data)', "pass"),
    ("checker.py", "document.check_shape()  # stage 8", "pass"),
    ("checker.py", 'reader.check_names(source)', "pass"),
    ("checker.py", 'return "retry", None, "CORE-IN-2a, case 2: no verdict", value', "pass"),
    ("checker.py", 'self.seen[key] = value, message.conversation, message.configuration', "pass"),
    ("checker.py", 'WEAKER = {(ENTRY_EMAIL, BASELINE)}', "WEAKER = set()"),
    ("checker.py", 'detached=signed)', "detached=None)"),
    ("checker.py", 'hashlib.sha256(reader.canonical_graph(options)).digest() + ', ""),
    ("checker.py", '"@context": document["@context"]}\n    unsigned', '}\n    unsigned'),
    ("checker.py", 'return "source-accepted" if answers == {"authorized"} else "status-withdrawn"', 'return "source-accepted"'),
    ("checker.py", 'return "source-not-authoritative" if named or entries else "source-unknown"', 'return "source-unknown"'),
    ("checker.py", 'self.operation = d.iri(body, AWP.operation)', 'self.operation = None'),
    ("checker.py", 'message.key, self.message = binding and binding["kid"], message', 'message.key, self.message = None, message'),
    ("checker.py", 'return "fail", "malformed", f"unexpected', 'raise; return "fail", "malformed", f"unexpected'),
    ("reader.py", "object_pairs_hook=_no_repeats, ", ""),
    ("reader.py", "parse_constant=_not_json,", ""),
    ("reader.py", "_bounds(text)\n", "pass\n"),
    ("reader.py", "_absolute(expanded)", "pass"),
    ("reader.py", "        rdflib.NORMALIZE_LITERALS = False\n", ""),
    ("reader.py", "raise Refused(\"malformed\", f\"undefined-term ({error.code})\") from error", "raise"),
    ("reader.py", "shacl_graph=_shapes(), advanced=False", "shacl_graph=_shapes(), advanced=False, focus_nodes=[self.root]"),
]


def refuses(node):
    """True if this `if` leads straight to a refusal, or to a reason that is one."""
    first = node.body[0]
    if isinstance(first, ast.Raise):
        return True
    return isinstance(first, ast.Return) and isinstance(first.value, ast.Constant) and first.value.value not in (
        None, "source-accepted", "fit-for-use")


def generated(name, text):
    lines, tree = text.splitlines(keepends=True), ast.parse(text)

    def cut(node, new):
        start = sum(len(line.encode()) for line in lines[:node.lineno - 1]) + node.col_offset
        end = sum(len(line.encode()) for line in lines[:node.end_lineno - 1]) + node.end_col_offset
        data = text.encode()
        return (data[:start] + new.encode() + data[end:]).decode()

    for node in ast.walk(tree):
        test = node.test if isinstance(node, ast.If) and refuses(node) else node.value if isinstance(node, ast.Return) else None
        if test is None:
            continue
        if isinstance(node, ast.If):
            yield f"{name}:{test.lineno} never: {ast.unparse(test)}", cut(test, "False")
        if isinstance(test, ast.BoolOp) and isinstance(test.op, ast.Or):
            for part in test.values:
                yield f"{name}:{part.lineno} without: {ast.unparse(part)}", cut(part, "False")


def mutants():
    for name in FILES:
        yield from ((name, *change) for change in generated(name, (HERE / name).read_text()))
    for name, old, new in BY_HAND:
        text = (HERE / name).read_text()
        if text.count(old) != 1:
            raise SystemExit(f"{name} has {text.count(old)} of: {old}")
        yield name, f"{name} by hand: {old.strip()}", text.replace(old, new)


def survives(mutant):
    name, what, text = mutant
    with tempfile.TemporaryDirectory() as root:
        folder = Path(root) / "eval" / HERE.name
        shutil.copytree(HERE, folder, ignore=shutil.ignore_patterns("__pycache__"))
        for data in ("traces", "scenarios", "profiles", "vocab"):
            (Path(root) / data).symlink_to(HERE.parents[1] / data)
        if name:
            (folder / name).write_text(text)
        try:  # without its limit on canonicalization, the program does not finish
            run = subprocess.run([sys.executable, "-m", "unittest", "-f"], cwd=folder, capture_output=True, timeout=120, check=False)
        except subprocess.TimeoutExpired:
            return what, False
        return what, run.returncode == 0


def main():
    if not survives((None, "unchanged", ""))[1]:
        raise SystemExit("the unchanged program fails its own tests")
    with ThreadPoolExecutor(cpu_count()) as pool:
        results = list(pool.map(survives, mutants()))
    alive = [what for what, lived in results if lived]
    print(f"{len(results)} changed programs, {len(results) - len(alive)} noticed by the tests, {len(alive)} not noticed")
    print("\n".join(alive))


if __name__ == "__main__":
    main()
