"""Verify Synap archives from the current build. Run in the repository root."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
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


# Check actual Unicode after JSON parsing, including valid UTF-8 that encodes the wrong Chinese text.
descriptions = {
    "package.json": "Synap 内网团队知识库，从中英文混合会话和工具轨迹中提炼、检索与组合可复用的方法。",
    "plugin/package.json": "Synap · 个人保留事实，团队共享方法",
    "plugin/.codex-plugin/plugin.json": "从会话和工具轨迹提炼团队方法",
}

def verify_description(name, data):
    if name in descriptions:
        metadata = json.loads(data.decode("utf8"))
        require(metadata.get("description") == descriptions[name], "unexpected UTF-8 description in " + name)

for path in descriptions:
    verify_description(path, Path(path).read_bytes())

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
        verify_description("plugin/" + member.name[8:], data)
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
required = {"src/client/workflow.ts", "src/shared/workflow.ts", "tests/workflow.test.ts", "evals/WORKFLOWS.md",
            *("evals/workflow-" + name + ".mjs" for name in ("cases","live","transfer","score","compose","comparison")),
            "evals/workflow-inputs.ts","evals/workflow-results.csv","evals/workflow-comparison.csv",
            "src/client/explorer.ts", "tests/explorer.test.ts", "evals/EXPLORER.md",
            "tests/concept-index.test.ts", "evals/concept-index.ts",
            "tests/concept-merge.test.ts", "src/server/senses.ts", "src/server/network.ts", "src/shared/network.ts",
            "tests/extraction-log.test.ts", "src/client/extraction-log.ts",
            "DESIGN.md", "DESIGN-0.12-CONCEPTS.zh-CN.md", "DESIGN-0.13-IMPLICIT-LEARNING.zh-CN.md",
            "src/client/objects.ts", "src/shared/usage.ts", "src/server/usage.ts", "tests/implicit.test.ts",
            "evals/implicit-dsh.mjs", "evals/implicit-live.mjs", "evals/implicit-transfer.mjs", "evals/implicit-inputs.ts", "evals/IMPLICIT.md", "evals/implicit-results.json", "src/server/knowledge.ts", "src/shared/claims.ts", "src/client/claims.ts",
            "src/server/explore.ts", "tests/evolution.test.ts", "tests/scope.test.ts", "evals/LEARNING-C.md",
            "evals/evolution-model.mjs", "evals/learning-report.mjs", "scripts/project-env.ps1", "src/client/frame.ts", "src/client/comparison.ts","src/server/concepts.ts","src/shared/learning.ts","fixtures/recorded-frames.json","tests/open.test.ts","evals/mixed.json","evals/open-model.mjs","examples/open.ts","src/server/doctor.ts","tests/chinese.test.ts","src/shared/language.ts","fixtures/chinese.json","AGENTS.md","tests/publication.test.ts","src/server/agent.ts","src/shared/intranet.ts","scripts/sign-bundle.mjs","scripts/update-key.pub","evals/transfer.ts","tests/rc2.test.ts","tests/dashboard.test.ts","src/client/dashboard.ts","fixtures/continuations.json", ".github/workflows/ci.yml", ".github/workflows/release.yml",
            "fixtures/business.json", "fixtures/diagnosis.json", "examples/replay.ts",
            "examples/compose.ts", "examples/probe.mjs", "evals/expected.json", "evals/run.ts",
            "tsconfig.dev.json", "scripts/verify_packages.py", "scripts/smoke-server.mjs",
            "scripts/test-temp.ts", "tests/temp.ts", "tests/temp.test.ts",
            "scripts/pack-pilot.mjs", "tests/pilot.test.ts", "evals/pilot/README.md",
            *("evals/pilot/" + name + ".ts" for name in
              ("batch", "cli", "collect", "demo", "diagnosis", "model", "pool", "replay", "report", "score"))}
env = {k: v for k, v in os.environ.items()
       if not k.upper().startswith(("SYNAP_", "DSH_", "GITHUB_", "GH_"))
       and k.upper() not in ("NODE_OPTIONS", "NODE_PATH", "DATABASE_URL")}
env.update(EXPECTED_VERSION=version, NO_PROXY="localhost,127.0.0.1")
# Keep extracted data in the project. Reject resolution into the ancestor
# node_modules tree in the smoke process, the packaged service and its children.
scratch = Path("tmp").resolve()
require(scratch.parent == Path.cwd().resolve(), "expected a project-local tmp directory")
scratch.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(prefix="synap-check-", dir=scratch) as tmp:
    for key, name in archives.items():
        with zipfile.ZipFile(root / name) as z:
            files = set(z.namelist())
            require(z.testzip() is None and len(files) == len(z.namelist()), name)
            require({"DESIGN.md", "DEPLOY.zh-CN.md"} <= files, "missing design or deployment guide")
            for rel in descriptions if key == "source" else ["package.json"]:
                verify_description(rel, z.read(rel))
            if key == "source":
                require(required <= files, required - files)
                require(not any("node_modules" in f.split("/") for f in files), name)
            else:
                require({"start.cmd", "dist/server/doctor.js", "scripts/update-key.pub", "dist/server/main.js", "node_modules/pg/package.json"} <= files, name)
            for entry in z.infolist():
                path = entry.filename
                check_name(path)
                require(not stat.S_ISLNK(entry.external_attr >> 16), path)
                if not path.startswith("node_modules/"):
                    same("ops/start.cmd" if path == "start.cmd" else path, z.read(entry))
            if key == "server":
                z.extractall(tmp)
    guard = Path(tmp) / "check-dependencies.mjs"
    guard.write_text("""import { registerHooks } from 'node:module'
const prefix = new URL('./', import.meta.url).href
registerHooks({resolve(specifier, context, next) {
    const result = next(specifier, context)
    if (result.url.includes('/node_modules/') && !result.url.startsWith(prefix))
        throw Error('Dependency resolved outside the server package')
    return result
}})
""", encoding="utf8")
    env.update(NODE_OPTIONS="--import=" + guard.as_uri(), TEMP=tmp, TMP=tmp, TMPDIR=tmp)
    smoke = Path("scripts/smoke-server.mjs").resolve()
    subprocess.run(["node", str(smoke)], cwd=tmp, env=env, check=True, timeout=100)
print("Verified version, digests, archive boundaries, examples, workflows and isolated server")
