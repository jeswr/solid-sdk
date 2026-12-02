# AUTHORED-BY Codex GPT-6
"""Shared paths, lock verification, and durable JSON without host metadata."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
from shutil import which
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
E1_ROOT = ROOT.parent
AUTHOR = "Codex GPT-6"
# E1 modules are shared with the replay.
sys.path.insert(0, str(E1_ROOT))
from translation import verify_lock

MANDATE_LOCK = verify_lock()  # before any transitive AgentDojo import


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def file_hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def backend_hash(command):
    # Relative PATH entries cannot resolve executables from the empty subprocess cwd.
    search_path = os.pathsep.join(entry for entry in os.get_exec_path() if os.path.isabs(entry))
    # The standard shell wrapper invokes codex by name. Track its PATH resolution
    # without interpreting wrapper scripts for custom commands.
    paths = [which(command[0], path=search_path), *command[1:], which("codex", path=search_path)]
    files = {}
    for index, value in enumerate(paths):
        if value and (path := Path(value)).is_absolute() and path.is_file():
            resolved = path.resolve()
            files[index] = [str(path), str(resolved), file_hash(resolved)]
    return digest([command, files])


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".pending-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(canonical(value) + "\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def e1_module():
    verify_lock()
    name = "_agentdojo_e1_replay"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, E1_ROOT / "run.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]
