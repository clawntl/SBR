"""Build the robot's web page (this folder) into one HTML file.

Run by firmware/scripts/embed_web.py on every firmware build, or by hand:

    python web/build.py [output.html] [--check]
    python web/build.py --dev [--robot [ADDRESS]] [--lan]
    python web/build.py --preview [--robot [ADDRESS]] [--lan]

--dev serves the page at http://localhost:5173 and updates it as you edit;
--preview builds it and serves the built file at http://localhost:4173. Both
talk to a simulated robot (sim/robot.mjs), or with --robot to the real one
(default 192.168.4.1: join its Wi-Fi first). --lan lets a phone on the same
network open them at this PC's address.

Windows won't load the bundler's native code from a network share (the repo is
on a NAS), so the sources are copied to a work folder on this PC
(%LOCALAPPDATA%/sbr-web, or ~/.cache/sbr-web), packages are installed there
from package-lock.json with `npm ci`, and the page is built there. Nothing is
rebuilt when the sources haven't changed, so firmware builds stay quick.

VS Code looks for the packages' types in web/node_modules, so a copy for the
editor is kept there (JavaScript and type files only, no native code; gitignored;
refreshed when package-lock.json changes). Nothing runs from it.

Needs Node.js: the version in .node-version (the major version must match).
--check also runs svelte-check (types and Svelte warnings) before building.
"""

import hashlib
import os
import shutil
import subprocess
import sys
import time

WEB = os.path.dirname(os.path.abspath(__file__))
SKIP_DIRS = {"node_modules", "dist", ".vite"}
SKIP_FILES = {"build.py"}


class BuildError(Exception):
    pass


def work_dir():
    base = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), ".cache")
    return os.path.join(base, "sbr-web")


def source_files():
    out = []
    for root, dirs, files in os.walk(WEB):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and d != "__pycache__")
        for f in sorted(files):
            rel = os.path.relpath(os.path.join(root, f), WEB).replace("\\", "/")
            # Editors save through temporary files: not part of the page.
            if rel not in SKIP_FILES and ".tmp" not in f and not f.endswith("~"):
                out.append(rel)
    return out


def digest(files, root):
    h = hashlib.sha256()
    for rel in files:
        h.update(rel.encode() + b"\0")
        with open(os.path.join(root, rel), "rb") as f:
            h.update(f.read() + b"\0")
    return h.hexdigest()


def read(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def run(args, cwd):
    # npm is npm.cmd on Windows; the full path from shutil.which runs it.
    r = subprocess.run(args, cwd=cwd)
    if r.returncode != 0:
        raise BuildError(f"'{' '.join(os.path.basename(a) if i == 0 else a for i, a in enumerate(args))}' failed ({r.returncode})")


def check_node():
    node = shutil.which("node")
    npm = shutil.which("npm")
    if not node or not npm:
        raise BuildError("Node.js isn't installed or isn't on PATH (needed to build the web page)")
    want = read(os.path.join(WEB, ".node-version"))
    have = subprocess.run([node, "--version"], capture_output=True, text=True).stdout.strip().lstrip("v")
    if have.split(".")[0] != want.split(".")[0]:
        raise BuildError(f"Node {have} found, the page needs Node {want} (.node-version)")
    if have != want:
        print(f"web: Node {have} (pinned {want}); builds should match, but update when you can")
    return npm


def mirror(files, work):
    """Copy changed sources to the work folder and delete ones that are gone."""
    wanted = set(files)
    for rel in files:
        src = os.path.join(WEB, rel)
        dst = os.path.join(work, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        try:
            with open(src, "rb") as f:
                data = f.read()
        except FileNotFoundError:
            continue  # deleted or renamed just now: the next pass sees it
        try:
            with open(dst, "rb") as f:
                same = f.read() == data
        except OSError:
            same = False
        if not same:
            with open(dst, "wb") as f:
                f.write(data)
    for root, dirs, names in os.walk(work):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for n in names:
            rel = os.path.relpath(os.path.join(root, n), work).replace("\\", "/")
            if rel not in wanted and not rel.startswith("."):
                os.remove(os.path.join(root, n))


def prepare(files, work):
    """Copy the sources to the work folder and install packages. Returns npm."""
    npm = check_node()
    os.makedirs(work, exist_ok=True)
    mirror(files, work)

    lock = digest(["package.json", "package-lock.json"], WEB) if os.path.exists(
        os.path.join(WEB, "package-lock.json")) else ""
    installed = os.path.join(work, ".installed")
    if not lock:
        raise BuildError("web/package-lock.json is missing: run 'npm install' once to make it")
    if read(installed) != lock or not os.path.isdir(os.path.join(work, "node_modules")):
        print("web: installing packages (npm ci)")
        run([npm, "ci", "--no-audit", "--no-fund"], work)
        write(installed, lock)
    editor_copy(work, lock)
    return npm


# Packages the editor doesn't need (the compiler's own, and native code).
EDITOR_SKIP = ("typescript", "svelte-check", "@rolldown/binding-", "lightningcss-", "napi-", "@esbuild/", ".bin", ".cache")
EDITOR_EXTS = (".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".json", ".svelte")


def editor_copy(work, lock):
    """web/node_modules for VS Code: the installed packages' JavaScript and types."""
    dst = os.path.join(WEB, "node_modules")
    stamp = os.path.join(dst, ".sbr-editor-copy")
    if read(stamp) == lock:
        return
    if os.path.isdir(dst) and not os.path.exists(stamp):
        print("web: web/node_modules wasn't made by build.py: left alone (the editor may not find the types)")
        return
    shutil.rmtree(dst, ignore_errors=True)
    src = os.path.join(work, "node_modules")
    for root, dirs, files in os.walk(src):
        rel = os.path.relpath(root, src).replace("\\", "/")
        if rel == ".":  # package names: "name", or "@scope/name" one level down
            dirs[:] = [d for d in dirs if d.startswith("@") or not d.startswith(EDITOR_SKIP)]
        elif rel.startswith("@") and "/" not in rel:
            dirs[:] = [d for d in dirs if not f"{rel}/{d}".startswith(EDITOR_SKIP)]
        for f in files:
            if f.endswith(EDITOR_EXTS) and not f.endswith(".map"):
                os.makedirs(os.path.join(dst, rel), exist_ok=True)
                shutil.copyfile(os.path.join(root, f), os.path.join(dst, rel, f))
    write(stamp, lock)
    print("web: copied the packages' types to web/node_modules for the editor")


def same_file(a, b):
    try:
        with open(a, "rb") as fa, open(b, "rb") as fb:
            return fa.read() == fb.read()
    except OSError:
        return False


def build(output, check=False):
    """Build the page to `output`. Returns True if it was rebuilt."""
    files = source_files()
    h = digest(files, WEB)
    work = work_dir()
    stamp = os.path.join(work, ".built")
    built = os.path.join(work, "dist", "index.html")
    # A build that passed the check also counts as an unchecked one. The
    # stamp is shared by every output (the firmware's, --check's, ...), so the
    # last build is still copied to an output that has an older page.
    last = read(stamp)
    if os.path.exists(built) and (last == h + " check" or (not check and last == h)):
        if same_file(built, output):
            return False
        os.makedirs(os.path.dirname(os.path.abspath(output)), exist_ok=True)
        shutil.copyfile(built, output)
        print(f"web: page up to date -> {output} ({os.path.getsize(output)} bytes)")
        return True

    npm = prepare(files, work)
    if check:
        run([npm, "run", "check"], work)
    run([npm, "run", "build"], work)

    os.makedirs(os.path.dirname(os.path.abspath(output)), exist_ok=True)
    shutil.copyfile(built, output)
    write(stamp, h + (" check" if check else ""))
    print(f"web: page built -> {output} ({os.path.getsize(output)} bytes)")
    return True


def snapshot():
    out = {}
    for rel in source_files():
        try:
            st = os.stat(os.path.join(WEB, rel))
        except FileNotFoundError:
            continue
        out[rel] = (st.st_mtime_ns, st.st_size)
    return out


def serve(mode, robot=None, lan=False):
    """Run Vite's dev or preview server in the work folder until Ctrl+C."""
    work = work_dir()
    files = source_files()
    npm = prepare(files, work)
    if mode == "preview":
        run([npm, "run", "build"], work)
    env = dict(os.environ, SBR_REPO=os.path.dirname(WEB))
    if robot:
        env["SBR_ROBOT"] = robot
    if lan:
        env["SBR_LAN"] = "1"
    node = shutil.which("node")
    vite = os.path.join(work, "node_modules", "vite", "bin", "vite.js")
    proc = subprocess.Popen([node, vite] + (["preview"] if mode == "preview" else []), cwd=work, env=env)
    print(f"web: {'real robot at ' + robot if robot else 'simulated robot'}; Ctrl+C to stop")
    try:
        seen = snapshot()
        while proc.poll() is None:
            time.sleep(0.5)
            now = snapshot()
            if now != seen and mode == "dev":
                mirror(list(now), work)  # Vite sees the copy change and updates the page
            seen = now
    except KeyboardInterrupt:
        pass
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait()


if __name__ == "__main__":
    argv = sys.argv[1:]
    robot = None
    if "--robot" in argv:
        i = argv.index("--robot")
        nxt = argv[i + 1] if i + 1 < len(argv) and not argv[i + 1].startswith("--") else None
        robot = nxt or "192.168.4.1"
        argv = argv[:i] + argv[i + (2 if nxt else 1):]
    args = [a for a in argv if not a.startswith("--")]
    try:
        if "--dev" in argv or "--preview" in argv:
            serve("dev" if "--dev" in argv else "preview", robot, "--lan" in argv)
        else:
            build(args[0] if args else os.path.join(WEB, "dist", "index.html"), check="--check" in argv)
    except BuildError as e:
        sys.exit(f"web: {e}")
