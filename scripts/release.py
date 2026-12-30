"""Build the offline distribution from the locked production dependency tree."""
from hashlib import sha256
import json, os, shutil, subprocess, tempfile
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
os.chdir(root)
release = root / 'release' / ('v'+json.loads(Path('package.json').read_text('utf8'))['version'])
release.mkdir(exist_ok=True,parents=True)
work = root / ".work"
work.mkdir(exist_ok=True)
version = json.loads(Path("package.json").read_text("utf8"))["version"]
plugin = release / f"dsh-synap-{version}.tgz"
assert plugin.is_file(), "Run npm run pack:plugin"
docs = ["LICENSE","README.md","DEPLOY.zh-CN.md", "DESIGN.md", "ARCHITECTURE.md", "ACCEPTANCE.md", "CHANGELOG.md", "package.json", "package-lock.json"]

def include(z, source, target=None):
    src = Path(source)
    assert src.exists(), source
    target = Path(target or src.name)
    if src.is_file():
        z.write(src, target.as_posix())
    else:
        for f in sorted(src.rglob("*")):
            if f.is_file() and not f.is_symlink():
                name = target / f.relative_to(src)
                if any(part in (".env",".npmrc",".git","__pycache__",".synap-pilot") for part in name.parts):
                    raise RuntimeError("unexpected private file")
                z.write(f, name.as_posix())

def archive(name):
    return ZipFile(name, "w", compression=ZIP_DEFLATED, compresslevel=6)

server = release / f"synap-server-{version}.zip"
with tempfile.TemporaryDirectory(prefix="ship-",dir=work) as tmp:
    for f in ("package.json","package-lock.json"):
        shutil.copyfile(f,Path(tmp)/f)
    npm = os.environ.get("npm_execpath")
    cmd = [shutil.which("node"),npm] if npm else [shutil.which("npm")]
    subprocess.run(cmd+["ci","--omit=dev","--ignore-scripts","--no-fund","--no-audit","--prefer-offline"],cwd=tmp,check=True)
    with archive(server) as z:
        include(z,Path(tmp)/"node_modules","node_modules")
        for f in [*docs,"DESIGN-0.12-CONCEPTS.zh-CN.md","DESIGN-0.13-IMPLICIT-LEARNING.zh-CN.md","evals/IMPLICIT.md","evals/EXPLORER.md","evals/WORKFLOWS.md","evals/workflow-results.csv","evals/workflow-comparison.csv","evals/CONCEPT-QUALITY.md","evals/concept-results.csv","evals/DISCOVERY.md","evals/discovery-results.csv","evals/implicit-results.json","scripts/update-key.pub","plugin/README.md","dist/server","dist/shared","console","ops/backup.mjs","ops/supervise.mjs","ops/nginx.conf.example"]:
            include(z,f,f)
        include(z,"ops/start.cmd","start.cmd")
source = release / f"synap-source-{version}.zip"
with archive(source) as z:
    for f in [*docs,"DESIGN-0.12-CONCEPTS.zh-CN.md","DESIGN-0.13-IMPLICIT-LEARNING.zh-CN.md","AGENTS.md","RELEASE_NOTES.md",".github/workflows","console","src","tests","fixtures","evals","examples","scripts","ops","plugin","tsconfig.json","tsconfig.dev.json",".prettierrc.json",".gitignore"]:
        include(z,f,f)
kit = subprocess.check_output(["node","scripts/pack-pilot.mjs"],text=True,encoding="utf8")
stage = Path(kit.strip().split()[-1]).resolve()
if stage.parent != root / "output" or not stage.name.startswith("pilot-kit-"):
    raise RuntimeError("unexpected pilot staging directory")
pilot = release / f"synap-pilot-{version}.zip"
with archive(pilot) as z:
    for line in (stage / "SHA256SUMS.txt").read_text("utf8").splitlines():
        digest,name = line.split()
        path = (stage/name).resolve()
        if not path.is_relative_to(stage) or sha256(path.read_bytes()).hexdigest() != digest:
            raise RuntimeError("invalid trial file")
        include(z,path,name)
    include(z,stage/"SHA256SUMS.txt")
artifacts = [plugin,server,source,pilot]
with (release/"SHA256SUMS.txt").open("w",encoding="utf8") as sums:
    for f in artifacts:
        print(sha256(f.read_bytes()).hexdigest(),f.name,sep="  ",file=sums)
        print(f.name, f.stat().st_size)
