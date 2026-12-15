"""Verify Synap archives from the current build. Run in the repository root."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
import zipfile


def require(ok, what):
    if not ok:
        raise RuntimeError(str(what))


def check_name(name):
    p = PurePosixPath(name)
    blocked = {".git", ".npmrc", ".env", ".work", "var", "output", "release", "experiments",
               "..", "server-data", "tmp", "__pycache__"}
    require(not p.is_absolute() and not set(p.parts) & blocked, name)
    require(not re.search(r"\.(?:sqlite3?|db|pfx|pem|key|jsonl|log|tgz|zip)$|:|\\", name, re.I), name)
    require(not any(part.startswith(".env.") for part in p.parts), name)


def same(path, data):
    require(Path(path).read_bytes() == data, path)


def manifest(path):
    return json.loads(Path(path).read_text(encoding="utf8"))


version = manifest("package.json")["version"]
require(re.fullmatch(r"\d+\.\d+\.\d+(?:-rc\.\d+)?", version), "version")
for file in ("plugin/package.json", "plugin/.codex-plugin/plugin.json", "package-lock.json"):
    require(manifest(file)["version"] == version, file)
root = Path("release") / ("v" + version)
plugin = f"dsh-synap-{version}.tgz"
archives = {key: f"synap-{key}-{version}.zip" for key in ("source", "server")}
lines = (root / "SHA256SUMS.txt").read_text(encoding="utf8").splitlines()
require(len(lines) == 4, "hash count")
sums = {name: digest for digest, name in (line.split() for line in lines)}
pilot = f"synap-pilot-{version}.zip"
require(set(sums) == {plugin, pilot, *archives.values()}, "hash names")
for name, digest in sums.items():
    require(hashlib.sha256((root / name).read_bytes()).hexdigest() == digest, name)

with tarfile.open(root / plugin, "r:gz") as tg:
    expected = {"package/" + f for f in manifest("plugin/package.json")["files"] + ["package.json"]}
    require(set(tg.getnames()) == expected and len(tg.getnames()) == len(expected), plugin)
    for member in tg.getmembers():
        check_name(member.name)
        require(member.isfile(), member.name)
        data = tg.extractfile(member).read()
        if member.name.endswith("/deployment.json"):
            if not os.environ.get("SYNAP_PACKAGE_URL") and not os.environ.get("SYNAP_PACKAGE_KEY"):
                require(json.loads(data) == {"url": "https://synap.internal","publicKey": Path("scripts/update-key.pub").read_text("utf8")}, "unexpected configuration")
        else:
            same("plugin/" + member.name[8:], data)

with zipfile.ZipFile(root / pilot) as z:
    items = set(z.namelist())
    require(items == {"lib/app.mjs","pilot.mjs","transfer.mjs","dictionary.json","fixtures/business.json","expected.json","LICENSE","LICENSE-Zod","README.md","SHA256SUMS.txt"}, "trial files")
    require(len(items) == len(z.namelist()) and z.testzip() is None, pilot)
    for line in z.read("SHA256SUMS.txt").decode("utf8").splitlines():
        digest,name = line.split()
        require(hashlib.sha256(z.read(name)).hexdigest() == digest,name)
required = {"AGENTS.md","tests/publication.test.ts","src/server/agent.ts","src/shared/intranet.ts","scripts/sign-bundle.mjs","scripts/update-key.pub","evals/transfer.ts","tests/rc2.test.ts","tests/dashboard.test.ts","src/client/dashboard.ts","fixtures/continuations.json", ".github/workflows/ci.yml", ".github/workflows/release.yml",
            "fixtures/business.json", "fixtures/diagnosis.json", "examples/replay.ts",
            "examples/compose.ts", "examples/probe.mjs", "evals/expected.json", "evals/run.ts",
            "tsconfig.dev.json", "scripts/verify_packages.py", "scripts/smoke-server.mjs",
            "scripts/pack-pilot.mjs", "tests/pilot.test.ts", "evals/pilot/README.md",
            *("evals/pilot/" + name + ".ts" for name in
              ("batch", "cli", "collect", "demo", "diagnosis", "model", "pool", "replay", "report", "score"))}
env = {k: v for k, v in os.environ.items()
       if not k.upper().startswith(("SYNAP_", "DSH_", "GITHUB_", "GH_"))
       and k.upper() not in ("NODE_OPTIONS", "NODE_PATH", "DATABASE_URL")}
env.update(EXPECTED_VERSION=version, NO_PROXY="localhost,127.0.0.1")
with tempfile.TemporaryDirectory(prefix="synap-check-") as tmp:
    for key, name in archives.items():
        with zipfile.ZipFile(root / name) as z:
            files = set(z.namelist())
            require(z.testzip() is None and len(files) == len(z.namelist()), name)
            if key == "source":
                require(required <= files, required - files)
                require(not any("node_modules" in f.split("/") for f in files), name)
            else:
                require({"start.cmd", "dist/server/main.js", "node_modules/pg/package.json"} <= files, name)
            for entry in z.infolist():
                path = entry.filename
                check_name(path)
                require(not stat.S_ISLNK(entry.external_attr >> 16), path)
                if not path.startswith("node_modules/"):
                    same("ops/start.cmd" if path == "start.cmd" else path, z.read(entry))
            if key == "server":
                z.extractall(tmp)
    shutil.copyfile("scripts/smoke-server.mjs", Path(tmp) / "smoke.mjs")
    subprocess.run(["node", "smoke.mjs"], cwd=tmp, env=env, check=True, timeout=100)
print("Verified version, digests, archive boundaries, examples, workflows and isolated server")
