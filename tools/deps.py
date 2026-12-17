#!/usr/bin/env python3
"""Backups of the outside code this project builds from.

The pins stay where they are used (platformio.ini, the VENDORED.md files,
web/package-lock.json, web/.node-version); tools/deps.json says what to back
up and where each pin is. Backups go to a folder outside both git projects
(deps.json "backup_dir": Robot SBR Mk2/Backups/dependencies). Nothing is ever
deleted from it, so every version the project has used stays restorable.

  python tools/deps.py backup      save anything not saved yet (and fetch the git copies)
  python tools/deps.py check       everything pinned now is saved, and the saved files are intact
  python tools/deps.py outdated    newer versions online; changes nothing
  python tools/deps.py test        build the web page offline, only from the backup
  python tools/deps.py test --firmware   ... and the firmware (and its unit tests)

What is saved:
  git/         full copies (all branches, tags, history) of the repos in deps.json
  platformio/  the platform, framework, compiler and tools the build uses, as installed
  npm/         every package in web/package-lock.json, as downloaded (checked against its hash)
  node/        Node.js at the version in web/.node-version
  python/      PlatformIO's own Python packages (pip freeze of its penv)
  index.json   what each file is, where it came from, its SHA-256

Restoring by hand is in the README.txt the backup writes next to them.
"""

import base64
import datetime
import gzip
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import tomllib
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = json.load(open(os.path.join(ROOT, "tools", "deps.json"), encoding="utf-8"))
BACKUP = os.path.normpath(os.path.join(ROOT, CFG["backup_dir"]))
INDEX = os.path.join(BACKUP, "index.json")
PIO_CORE = os.environ.get("PLATFORMIO_CORE_DIR") or os.path.join(os.path.expanduser("~"), ".platformio")
PENV_PY = os.path.join(PIO_CORE, "penv", "Scripts" if os.name == "nt" else "bin", "python" + (".exe" if os.name == "nt" else ""))
TEST_DIR = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), ".cache"), "sbr-deps-test")
UA = {"User-Agent": "sbr-deps-backup"}
SKIP_NAMES = {"__pycache__", ".git"}


class Fail(Exception):
    pass


def replace(src, dst):
    """os.replace, retried: on the NAS (SMB) a file just written is sometimes
    still held for a moment and the rename is refused."""
    for i in range(20):
        try:
            return os.replace(src, dst)
        except PermissionError:
            if i == 19:
                raise
            time.sleep(0.25)


def say(msg=""):
    print(msg, flush=True)


def today():
    return datetime.date.today().isoformat()


def rel(path):
    return os.path.relpath(path, BACKUP).replace("\\", "/")


def run(args, cwd=None, env=None, quiet=False):
    r = subprocess.run(args, cwd=cwd, env=env, capture_output=quiet, text=True)
    if r.returncode != 0:
        detail = (r.stderr or r.stdout or "").strip()[-2000:] if quiet else ""
        raise Fail(f"'{' '.join(os.path.basename(str(a)) if i == 0 else str(a) for i, a in enumerate(args))}' failed ({r.returncode}) {detail}")
    return r.stdout if quiet else ""


# The backup's own repos are on the NAS, owned by its account: allowed for
# these commands only (your git config is left alone).
GIT = ["git", "-c", "safe.directory=*"]


def git(*args, quiet=True):
    return run([*GIT, *args], quiet=quiet)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def http_json(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return json.load(r)


def download(url, dest):
    """Downloads to dest (via a .part file). Returns (sha256, sha512, size)."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"
    h256, h512, size = hashlib.sha256(), hashlib.sha512(), 0
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r, open(part, "wb") as f:
        for chunk in iter(lambda: r.read(1 << 20), b""):
            f.write(chunk)
            h256.update(chunk)
            h512.update(chunk)
            size += len(chunk)
    replace(part, dest)
    return h256.hexdigest(), h512.digest(), size


class HashWriter:
    """A file that hashes what is written to it."""

    def __init__(self, f):
        self.f, self.h, self.size = f, hashlib.sha256(), 0

    def write(self, b):
        self.h.update(b)
        self.size += len(b)
        return self.f.write(b)

    def flush(self):
        self.f.flush()


def make_tgz(src_dir, arcname, dest):
    """Packs a folder as dest (.tar.gz, via a .part file). Returns (sha256, size)."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"

    def keep(ti):
        return None if os.path.basename(ti.name) in SKIP_NAMES else ti

    with open(part, "wb") as raw:
        hw = HashWriter(raw)
        with gzip.GzipFile(fileobj=hw, mode="wb", compresslevel=6, mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w|") as tar:
                tar.add(src_dir, arcname=arcname, filter=keep)
    replace(part, dest)
    return hw.h.hexdigest(), hw.size


def extract_tgz(path, dest):
    with tarfile.open(path, "r:gz") as tar:
        tar.extractall(dest, filter="data")


# ---------------------------------------------------------------- index --

def load_index():
    try:
        with open(INDEX, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {"items": {}}


def save_index(index):
    os.makedirs(BACKUP, exist_ok=True)
    tmp = INDEX + ".part"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(index, f, indent=1, sort_keys=True)
    replace(tmp, INDEX)


# ------------------------------------------------- what the build pins now --

def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def git_wanted():
    out = []
    for g in CFG["git"]:
        pins = []
        for p in g.get("pins", []):
            m = re.search(p["regex"], read(p["file"]))
            if not m:
                raise Fail(f"{p['file']}: no pin matching {p['regex']}")
            pins.append({"commit": m.group(1), "file": p["file"], "path": p.get("path")})
        out.append({**g, "pins": pins, "dir": os.path.join(BACKUP, "git", g["name"].replace("/", "__") + ".git")})
    return out


def piopm(path):
    try:
        with open(os.path.join(path, ".piopm"), encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return None


def pio_wanted():
    """The installed PlatformIO pieces the build uses, with their versions."""
    out = []
    p = CFG["platformio"]
    ini = read("firmware/platformio.ini")
    for area, names in (("platforms", p["platforms"]), ("packages", p["packages"]), ("tools", p["tools"])):
        for name in names:
            d = os.path.join(PIO_CORE, area, name)
            if not os.path.isdir(d):
                raise Fail(f"{d} is missing: build the firmware once first")
            meta = piopm(d)
            if meta:
                version, source = meta["version"], meta["spec"].get("uri") or f"{meta['spec'].get('owner')}/{name}"
            else:  # tools/ (installed by esp_install): package.json
                with open(os.path.join(d, "package.json"), encoding="utf-8") as f:
                    version, source = json.load(f)["version"], f"esp_install ({name})"
            if area == "platforms":
                pinned = re.search(r"^platform\s*=\s*(\S*" + ("espressif32" if name == "espressif32" else name) + r"\S*)", ini, re.M)
                if pinned and pinned.group(1).startswith("http") and pinned.group(1) != source:
                    raise Fail(f"installed {name} came from {source}, platformio.ini pins {pinned.group(1)}: build once to install it")
            out.append({"key": f"pio:{area}/{name}@{version}", "dir": d, "area": area, "name": name, "version": version,
                        "source": source, "file": os.path.join(BACKUP, "platformio", area, f"{name}@{version}.tar.gz")})
    for lib in p["libdeps"]:
        d = os.path.join(ROOT, "firmware", ".pio", "libdeps", lib["env"], lib["name"])
        meta = piopm(d)
        if not meta:
            raise Fail(f"{d} is missing: run the {lib['env']} tests once first")
        version = meta["version"]
        out.append({"key": f"pio:libdeps/{lib['env']}/{lib['name']}@{version}", "dir": d, "area": f"libdeps/{lib['env']}",
                    "name": lib["name"], "version": version, "source": f"{meta['spec'].get('owner')}/{lib['name']} (PlatformIO registry)",
                    "file": os.path.join(BACKUP, "platformio", "libdeps", lib["env"], f"{lib['name']}@{version}.tar.gz")})
    return out


def npm_wanted():
    lock = json.loads(read("web/package-lock.json"))
    out = []
    for path, pkg in lock["packages"].items():
        if not path or "resolved" not in pkg:
            continue
        name = path.split("node_modules/")[-1]
        safe = name.replace("/", "__")
        out.append({"key": f"npm:{name}@{pkg['version']}", "name": name, "version": pkg["version"], "url": pkg["resolved"],
                    "integrity": pkg["integrity"], "file": os.path.join(BACKUP, "npm", f"{safe}-{pkg['version']}.tgz")})
    return out


def node_wanted():
    v = read("web/.node-version").strip().lstrip("v")
    out = []
    for build in CFG["node_builds"]:
        ext = "zip" if build.startswith("win") else "tar.xz"
        name = f"node-v{v}-{build}.{ext}"
        out.append({"key": f"node:{v}/{build}", "version": v, "name": name, "url": f"https://nodejs.org/dist/v{v}/{name}",
                    "sums": f"https://nodejs.org/dist/v{v}/SHASUMS256.txt", "file": os.path.join(BACKUP, "node", f"v{v}", name)})
    return out


def pip_freeze():
    """PlatformIO's penv: (packages from PyPI, editable installs as paths inside the PlatformIO folder)."""
    if not os.path.isfile(PENV_PY):
        raise Fail(f"{PENV_PY} is missing: build the firmware once first")
    out, editable = [], []
    for line in run([PENV_PY, "-m", "pip", "freeze", "--all"], quiet=True).splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("-e "):  # esptool, from the tool-esptoolpy package (saved with PlatformIO)
            path = os.path.normpath(line[3:].strip())
            r = os.path.relpath(path, PIO_CORE)
            if r.startswith(".."):
                raise Fail(f"PlatformIO's Python has {line}, outside the PlatformIO folder: not handled")
            editable.append(r.replace("\\", "/"))
            continue
        if "==" not in line:
            raise Fail(f"PlatformIO's Python has {line}: not handled")
        name, version = line.split("==", 1)
        out.append({"key": f"pip:{name.lower()}=={version}", "name": name, "version": version})
    return out, editable


def pip_wanted():
    return pip_freeze()[0]


def penv_python_version():
    with open(os.path.join(PIO_CORE, "penv", "pyvenv.cfg"), encoding="utf-8") as f:
        cfg = dict(l.split("=", 1) for l in f.read().splitlines() if "=" in l)
    cfg = {k.strip(): v.strip() for k, v in cfg.items()}
    return cfg.get("version_info") or cfg.get("version"), cfg.get("home")


# --------------------------------------------------------------- backup --

def backup_git(index):
    for g in git_wanted():
        key = f"git:{g['name']}"
        if os.path.isdir(g["dir"]):
            say(f"git  {g['name']}: fetching")
            # Never prune: branches or tags deleted there stay here.
            git("-C", g["dir"], "fetch", "--tags", "origin", "+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*")
        else:
            say(f"git  {g['name']}: copying")
            os.makedirs(os.path.dirname(g["dir"]), exist_ok=True)
            git("clone", "--mirror", g["url"], g["dir"])
        head = git("-C", g["dir"], "rev-parse", "HEAD").strip()
        missing = [p["commit"] for p in g["pins"] if subprocess.run(
            [*GIT, "-C", g["dir"], "cat-file", "-e", p["commit"] + "^{commit}"], capture_output=True).returncode]
        if missing:
            raise Fail(f"{g['name']}: pinned commit(s) {', '.join(missing)} aren't in the repo any more: keep this backup safe")
        index["items"][key] = {"kind": "git", "dir": rel(g["dir"]), "source": g["url"], "why": g["why"], "head": head,
                               "pins": [p["commit"] for p in g["pins"]], "fetched": today()}
        save_index(index)


def backup_npm(index):
    todo = [n for n in npm_wanted() if n["key"] not in index["items"]]
    say(f"npm  {len(todo)} to download" if todo else "npm  all saved")
    for n in todo:
        algo, want = n["integrity"].split("-", 1)
        if algo != "sha512":
            raise Fail(f"{n['key']}: integrity {algo} not handled")
        sha256, sha512, size = download(n["url"], n["file"])
        if base64.b64encode(sha512).decode() != want:
            os.remove(n["file"])
            raise Fail(f"{n['key']}: downloaded file doesn't match the lockfile's hash")
        index["items"][n["key"]] = {"kind": "npm", "file": rel(n["file"]), "source": n["url"], "integrity": n["integrity"],
                                    "sha256": sha256, "size": size, "saved": today()}
        save_index(index)


def backup_node(index):
    for n in node_wanted():
        if n["key"] in index["items"]:
            say(f"node {n['name']}: saved")
            continue
        say(f"node {n['name']}: downloading")
        sums_file = os.path.join(os.path.dirname(n["file"]), "SHASUMS256.txt")
        download(n["sums"], sums_file)
        with open(sums_file, encoding="utf-8") as f:
            sums = dict(reversed(l.split()) for l in f if l.strip())
        sha256, _, size = download(n["url"], n["file"])
        if sums.get(n["name"]) != sha256:
            os.remove(n["file"])
            raise Fail(f"{n['name']}: doesn't match nodejs.org's SHASUMS256.txt")
        index["items"][n["key"]] = {"kind": "node", "file": rel(n["file"]), "source": n["url"], "sha256": sha256, "size": size,
                                    "saved": today()}
        save_index(index)


def backup_pip(index):
    wanted = pip_wanted()
    todo = [p for p in wanted if p["key"] not in index["items"]]
    say(f"python {len(todo)} to download" if todo else "python all saved")
    py_dir = os.path.join(BACKUP, "python")
    os.makedirs(py_dir, exist_ok=True)
    norm = lambda s: re.sub(r"[-_.]+", "_", s).lower()
    for p in todo:
        before = set(os.listdir(py_dir))
        with tempfile.TemporaryDirectory() as tmp:
            run([PENV_PY, "-m", "pip", "download", "--no-deps", "--disable-pip-version-check", "-q", "-d", tmp,
                 f"{p['name']}=={p['version']}"], quiet=True)
            files = os.listdir(tmp)
            if len(files) != 1:
                raise Fail(f"{p['key']}: pip downloaded {files}")
            f = files[0]
            if not norm(f).startswith(norm(p["name"]) + "_"):
                raise Fail(f"{p['key']}: unexpected file {f}")
            dest = os.path.join(py_dir, f)
            if f not in before:
                shutil.copyfile(os.path.join(tmp, f), dest + ".part")
                replace(dest + ".part", dest)
        index["items"][p["key"]] = {"kind": "pip", "file": rel(dest), "source": f"https://pypi.org/project/{p['name']}/{p['version']}/",
                                    "sha256": sha256_file(dest), "size": os.path.getsize(dest), "saved": today()}
        save_index(index)
    # What the editable ones need to be built (esptool: setuptools), so pip can build them offline.
    for e in pip_freeze()[1]:
        with open(os.path.join(PIO_CORE, e, "pyproject.toml"), "rb") as f:
            needs = tomllib.load(f).get("build-system", {}).get("requires", [])
        key = f"pip-build:{e}:{'|'.join(needs)}"
        if not needs or key in index["items"]:
            continue
        say(f"python build tools for {e}: {', '.join(needs)}")
        with tempfile.TemporaryDirectory() as tmp:
            run([PENV_PY, "-m", "pip", "download", "--disable-pip-version-check", "-q", "-d", tmp, *needs], quiet=True)
            files = []
            for f in sorted(os.listdir(tmp)):
                dest = os.path.join(py_dir, f)
                if not os.path.exists(dest):
                    shutil.copyfile(os.path.join(tmp, f), dest + ".part")
                    replace(dest + ".part", dest)
                files.append(f)
        for f in files:
            dest = os.path.join(py_dir, f)
            index["items"][f"pip-build:{f}"] = {"kind": "pip", "file": rel(dest), "source": "PyPI (build tool)",
                                                "sha256": sha256_file(dest), "size": os.path.getsize(dest), "saved": today()}
        index["items"][key] = {"kind": "pip-build", "files": files, "saved": today()}
        save_index(index)
    # What the penv had, for restoring it (python/requirements.txt: the latest; dated copies kept).
    ver, _ = penv_python_version()
    reqs = "".join(f"{p['name']}=={p['version']}\n" for p in wanted)
    head = f"# PlatformIO's penv on {today()}: Python {ver}\n" + "".join(
        f"# editable: {e} (then: pip install --no-index --find-links <this folder> --no-deps -e <PlatformIO folder>/{e})\n"
        for e in pip_freeze()[1])
    for name in ("requirements.txt", f"requirements-{today()}.txt"):
        with open(os.path.join(py_dir, name), "w", encoding="utf-8") as f:
            f.write(head + reqs)


def backup_pio(index):
    for p in pio_wanted():
        if p["key"] in index["items"] and os.path.isfile(p["file"]):
            say(f"pio  {p['area']}/{p['name']}@{p['version']}: saved")
            continue
        say(f"pio  {p['area']}/{p['name']}@{p['version']}: packing (big ones take minutes)")
        sha256, size = make_tgz(p["dir"], p["name"], p["file"])
        index["items"][p["key"]] = {"kind": "platformio", "file": rel(p["file"]), "source": p["source"], "area": p["area"],
                                    "sha256": sha256, "size": size, "saved": today()}
        save_index(index)
        say(f"     {size / 1e6:,.0f} MB")


README = """Backups of the outside code the SBR project builds from
=========================================================

Made by SBR/tools/deps.py (see its header and SBR/tools/deps.json); index.json
says what each file is, where it came from and its SHA-256. Not in git, on
purpose. Nothing here is ever deleted by the script.

Check it:   python SBR/tools/deps.py check
Prove it:   python SBR/tools/deps.py test --firmware   (builds offline from here)

Restoring by hand
-----------------
git/        Full copies: git clone "<this folder>/git/clawntl__BLDC-Driver.git"
            (push one to a new GitHub repo to put it back online).
platformio/ Unpack each .tar.gz into the matching folder of ~/.platformio
            (platforms/, packages/, tools/); libdeps/<env>/ ones into
            SBR/firmware/.pio/libdeps/<env>/. A package keeps its .piopm,
            so PlatformIO sees it as installed and doesn't download it.
            The ACAN-ESP32FD library comes from git/ (lib_deps can point at
            git+file:///<copy>.git#<commit>).
python/     PlatformIO's own Python packages (requirements.txt: the latest
            list). Make ~/.platformio/penv with the Python version named in
            it, then: penv/Scripts/python -m pip install --no-index --no-deps
            --find-links <this folder>/python -r <this folder>/python/requirements.txt
            then the editable one(s) named at its top (from the PlatformIO folder).
npm/        The web page's packages. Point package-lock.json's "resolved"
            entries at these files (tools/deps.py test does it), then npm ci.
node/       Node.js, as from nodejs.org.
"""


def cmd_backup(args):
    os.makedirs(BACKUP, exist_ok=True)
    index = load_index()
    say(f"Backing up to {BACKUP}")
    backup_git(index)
    backup_node(index)
    backup_npm(index)
    backup_pip(index)
    backup_pio(index)
    with open(os.path.join(BACKUP, "README.txt"), "w", encoding="utf-8") as f:
        f.write(README)
    total = sum(v.get("size", 0) for v in index["items"].values())
    say(f"Done: {len(index['items'])} items, {total / 1e9:.2f} GB of files (plus the git copies)")
    return cmd_check(["--quick"])


# ---------------------------------------------------------------- check --

def cmd_check(args):
    quick = "--quick" in args
    index = load_index()
    items = index["items"]
    problems = []
    current = set()
    for g in git_wanted():
        current.add(f"git:{g['name']}")
        if not os.path.isdir(g["dir"]):
            problems.append(f"missing: git copy of {g['name']}")
            continue
        for p in g["pins"]:
            if subprocess.run([*GIT, "-C", g["dir"], "cat-file", "-e", p["commit"] + "^{commit}"], capture_output=True).returncode:
                problems.append(f"missing: {g['name']} commit {p['commit']} ({p['file']})")
    for n in npm_wanted() + node_wanted() + pip_wanted() + pio_wanted():
        current.add(n["key"])
        if n["key"] not in items:
            problems.append(f"not saved: {n['key']}")
    current |= {k for k in items if k.startswith("pip-build:")}  # build tools of the editable installs
    checked = 0
    for key, it in sorted(items.items()):
        if "file" not in it or (quick and key not in current):
            continue
        path = os.path.join(BACKUP, it["file"])
        if not os.path.isfile(path):
            problems.append(f"file gone: {it['file']}")
        elif os.path.getsize(path) != it["size"]:
            problems.append(f"wrong size: {it['file']}")
        elif not quick and sha256_file(path) != it["sha256"]:
            problems.append(f"damaged (SHA-256 differs): {it['file']}")
        checked += 1
    if not quick:
        for g in git_wanted():
            if os.path.isdir(g["dir"]):
                r = subprocess.run([*GIT, "-C", g["dir"], "fsck", "--no-progress", "--connectivity-only"], capture_output=True, text=True)
                if r.returncode:
                    problems.append(f"git copy damaged: {g['name']}: {r.stderr.strip()[:300]}")
    old = len([k for k in items if k not in current])
    say(f"check: {len(current)} pinned now, {checked} files {'sized' if quick else 'hashed'}, {old} older versions kept")
    for p in problems:
        say("  " + p)
    say("check: OK" if not problems else f"check: {len(problems)} problem(s): run 'python tools/deps.py backup'")
    return 1 if problems else 0


# ------------------------------------------------------------- outdated --

def cmd_outdated(args):
    rows = []

    def row(what, pinned, latest, note=""):
        rows.append((what, pinned, latest, "" if pinned == latest else "newer" if latest not in ("?", "") else "", note))

    for g in git_wanted():
        try:
            head = git("ls-remote", g["url"], "HEAD").split()[0]
        except Fail as e:
            row(g["name"], "", "?", str(e)[:60])
            continue
        if os.path.isdir(g["dir"]):
            git("-C", g["dir"], "fetch", "--tags", "origin", "+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*")
        if not g["pins"]:
            row(g["name"], "(latest)", head[:9])
        for p in g["pins"]:
            note = ""
            if p.get("path") and os.path.isdir(g["dir"]):
                changes = git("-C", g["dir"], "log", "--oneline", f"{p['commit']}..{head}", "--", p["path"]).strip().splitlines()
                note = f"{len(changes)} commit(s) changed {p['path']} since" if changes else f"{p['path']} unchanged"
            if g["name"] == "clawntl/BLDC-Driver":
                rows.append((g["name"], "(latest)", head[:9], "", f"backup has {load_index()['items'].get('git:' + g['name'], {}).get('head', '?')[:9]}"))
                rows.append(("  " + p["file"], p["commit"][:9], head[:9], "", note))
            else:
                row(g["name"], p["commit"][:9], head[:9], note)
    ini = read("firmware/platformio.ini")
    m = re.search(r"platform-espressif32/releases/download/([^/]+)/", ini)
    try:
        tag = http_json("https://api.github.com/repos/pioarduino/platform-espressif32/releases/latest")["tag_name"]
    except Exception as e:
        tag = "?"
    row("pioarduino platform-espressif32", m.group(1) if m else "?", tag, "Arduino-ESP32 and ESP-IDF come with it")
    try:
        core = http_json("https://api.github.com/repos/espressif/arduino-esp32/releases/latest")["tag_name"]
    except Exception:
        core = "?"
    fw = piopm(os.path.join(PIO_CORE, "packages", "framework-arduinoespressif32"))
    row("  Arduino-ESP32 (via the platform)", fw["version"] if fw else "?", core)
    try:
        unity = http_json("https://api.registry.platformio.org/v3/packages/throwtheswitch/library/Unity")["version"]["name"]
    except Exception:
        unity = "?"
    row("Unity (native tests)", re.search(r"Unity@(\S+)", ini).group(1), unity)
    pio_ver = next((p["version"] for p in pip_wanted() if p["name"].lower() == "platformio"), "?")
    try:
        latest = http_json("https://pypi.org/pypi/platformio/json")["info"]["version"]
    except Exception:
        latest = "?"
    row("PlatformIO Core", pio_ver, latest)
    pkg = json.loads(read("web/package.json"))
    for name, ver in {**pkg.get("dependencies", {}), **pkg.get("devDependencies", {})}.items():
        try:
            latest = http_json(f"https://registry.npmjs.org/{name}/latest")["version"]
        except Exception:
            latest = "?"
        row(f"npm {name}", ver, latest)
    node = read("web/.node-version").strip()
    try:
        rel_ = http_json("https://nodejs.org/dist/index.json")
        lts = next(r["version"].lstrip("v") for r in rel_ if r["lts"])
        same = next(r["version"].lstrip("v") for r in rel_ if r["version"].lstrip("v").split(".")[0] == node.split(".")[0])
    except Exception:
        lts = same = "?"
    row("Node.js", node, same, f"latest LTS {lts}")
    held = CFG.get("held", {})
    rows = [(r[0], r[1], r[2], r[3], held[r[0]] if r[3] and r[0] in held else r[4]) for r in rows]
    w = [max(len(r[i]) for r in rows) for i in range(3)]
    say(f"{'':{w[0]}}  {'pinned':{w[1]}}  {'latest':{w[2]}}")
    for r in rows:
        say(f"{r[0]:{w[0]}}  {r[1]:{w[1]}}  {r[2]:{w[2]}}  {('held ' if r[0] in held else 'NEWER ') if r[3] else ''}{r[4]}")
    say("Nothing was changed. To update one, change its pin (where the 'pinned' column comes from), build and test, then run backup.")
    return 0


# ----------------------------------------------------------------- test --

OFFLINE = {"HTTP_PROXY": "http://127.0.0.1:9", "HTTPS_PROXY": "http://127.0.0.1:9", "ALL_PROXY": "http://127.0.0.1:9",
           "http_proxy": "http://127.0.0.1:9", "https_proxy": "http://127.0.0.1:9", "all_proxy": "http://127.0.0.1:9",
           "NO_PROXY": "", "no_proxy": "", "npm_config_offline": "true"}


def fresh(path):
    shutil.rmtree(path, ignore_errors=True)
    os.makedirs(path)
    return path


def test_web(index):
    say("test: web page, offline, with Node and the packages from the backup")
    base = fresh(os.path.join(TEST_DIR, "web-test"))
    n = node_wanted()[0]
    with zipfile.ZipFile(os.path.join(BACKUP, index["items"][n["key"]]["file"])) as z:
        z.extractall(base)
    node_dir = os.path.join(base, n["name"].rsplit(".", 1)[0])
    node = os.path.join(node_dir, "node.exe" if os.name == "nt" else "bin/node")
    npm = [node, os.path.join(node_dir, "node_modules", "npm", "bin", "npm-cli.js")]
    spec = importlib.util.spec_from_file_location("sbr_web_build", os.path.join(ROOT, "web", "build.py"))
    wb = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(wb)
    web = os.path.join(base, "web")
    for f in wb.source_files():
        os.makedirs(os.path.dirname(os.path.join(web, f)), exist_ok=True)
        shutil.copyfile(os.path.join(ROOT, "web", f), os.path.join(web, f))
    # The lockfile's downloads point at copies of the saved packages.
    tars = fresh(os.path.join(base, "npm"))
    lock_path = os.path.join(web, "package-lock.json")
    lock = json.load(open(lock_path, encoding="utf-8"))
    for pkg in npm_wanted():
        it = index["items"][pkg["key"]]
        dst = os.path.join(tars, os.path.basename(it["file"]))
        shutil.copyfile(os.path.join(BACKUP, it["file"]), dst)
        lock["packages"]["node_modules/" + pkg["name"]]["resolved"] = "file:" + dst.replace("\\", "/")
    json.dump(lock, open(lock_path, "w", encoding="utf-8"), indent=2)
    env = dict(os.environ, **OFFLINE, PATH=node_dir + os.pathsep + os.environ["PATH"], npm_config_cache=os.path.join(base, "cache"))
    run(npm + ["ci", "--offline", "--no-audit", "--no-fund"], cwd=web, env=env, quiet=True)
    run(npm + ["run", "build"], cwd=web, env=env, quiet=True)
    out = os.path.join(web, "dist", "index.html")
    if not os.path.isfile(out):
        raise Fail("no dist/index.html")
    say(f"test: web page built offline ({os.path.getsize(out):,} bytes) with Node {n['version']}")


def test_firmware(index, reuse=False):
    say("test: firmware, offline, with PlatformIO, its Python, the platform and libraries from the backup")
    base = os.path.join(TEST_DIR, "fw-test")
    core = os.path.join(base, "core")
    libdeps = os.path.join(base, "libdeps")
    py = os.path.join(core, "penv", "Scripts" if os.name == "nt" else "bin", "python" + (".exe" if os.name == "nt" else ""))
    done = os.path.join(base, "restored")
    if reuse and os.path.exists(done):
        say("  reusing the last restore (--reuse)")
    else:
        restore_pio(index, base, core, libdeps, py)
        open(done, "w").close()
    build_offline(base, core, libdeps, py)


def restore_pio(index, base, core, libdeps, py):
    for d in (core, libdeps):
        fresh(d)
    if os.path.exists(os.path.join(base, "restored")):
        os.remove(os.path.join(base, "restored"))
    # PlatformIO's Python, from the saved packages
    ver, home = penv_python_version()
    base_py = os.path.join(home, "python.exe" if os.name == "nt" else "python3")
    if not os.path.isfile(base_py):
        raise Fail(f"needs Python {ver} at {home} (what made PlatformIO's penv)")
    say(f"  penv from python/ (Python {ver})")
    run([base_py, "-m", "venv", os.path.join(core, "penv")], quiet=True)
    py_dir = os.path.join(BACKUP, "python")
    # The platform, packages and tools
    for p in pio_wanted():
        it = index["items"][p["key"]]
        say(f"  unpacking {p['area']}/{p['name']}@{p['version']}")
        dest = os.path.join(libdeps, p["area"].split("/", 1)[1]) if p["area"].startswith("libdeps/") else os.path.join(core, p["area"])
        extract_tgz(os.path.join(BACKUP, it["file"]), dest)
    reqs = os.path.join(py_dir, "requirements.txt")
    pip = [py, "-m", "pip", "install", "--no-index", "--disable-pip-version-check", "-q", "--find-links", py_dir]
    # The list is every package at its exact version (pip freeze --all), so no resolving: esp-coredump
    # needs esptool, which isn't from PyPI but from tool-esptoolpy (below).
    run(pip + ["--no-deps", "-r", reqs], env=dict(os.environ, **OFFLINE), quiet=True)
    with open(reqs, encoding="utf-8") as f:
        for e in re.findall(r"^# editable: (\S+)", f.read(), re.M):
            run(pip + ["--no-deps", "-e", os.path.join(core, e)], env=dict(os.environ, **OFFLINE), quiet=True)


def build_offline(base, core, libdeps, py):
    # ACAN from the git copy (a path PlatformIO can read in a URL)
    acan = next(g for g in git_wanted() if g["name"] == "clawntl/ACAN-ESP32FD")
    acan_copy = os.path.join(base, "ACAN-ESP32FD.git")
    shutil.rmtree(acan_copy, ignore_errors=True)
    git("clone", "--mirror", "--no-hardlinks", acan["dir"], acan_copy)
    ini = read("firmware/platformio.ini").replace(acan["url"], "file:///" + acan_copy.replace("\\", "/"))
    ini = ini.replace("ACAN_ESP32FD=file:", "ACAN_ESP32FD=git+file:")
    ini_path = os.path.join(base, "platformio.ini")
    with open(ini_path, "w", encoding="utf-8") as f:
        f.write(ini)
    env = dict(os.environ, **OFFLINE, PLATFORMIO_CORE_DIR=core, PLATFORMIO_BUILD_DIR=os.path.join(base, "build"),
               PLATFORMIO_LIBDEPS_DIR=libdeps, PLATFORMIO_SETTING_ENABLE_TELEMETRY="No",
               PLATFORMIO_SETTING_CHECK_PLATFORMIO_INTERVAL="3650", PLATFORMIO_SETTING_CHECK_PRUNE_SYSTEM_THRESHOLD="0",
               PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    env.pop("PYTHONHOME", None)
    fw = os.path.join(ROOT, "firmware")
    say("  building s31zero")
    run([py, "-m", "platformio", "run", "-e", "s31zero", "-d", fw, "-c", ini_path], env=env)
    say("  running the native tests")
    run([py, "-m", "platformio", "test", "-e", "native", "-d", fw, "-c", ini_path], env=env)
    say("test: firmware built and tested offline")


def cmd_test(args):
    index = load_index()
    if cmd_check(["--quick"]):
        raise Fail("the backup isn't complete")
    test_web(index)
    if "--firmware" in args:
        test_firmware(index, reuse="--reuse" in args)
    return 0


def main():
    cmds = {"backup": cmd_backup, "check": cmd_check, "outdated": cmd_outdated, "test": cmd_test}
    if len(sys.argv) < 2 or sys.argv[1] not in cmds:
        say(__doc__)
        return 2
    try:
        return cmds[sys.argv[1]](sys.argv[2:])
    except Fail as e:
        say(f"deps: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
