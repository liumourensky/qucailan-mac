"""Print a NUL-delimited inside-out signing plan without following symlinks."""
from pathlib import Path
import os
import plistlib
import subprocess
import sys


def bundle_entry(bundle):
    if bundle.suffix == ".framework":
        root = bundle / "Versions/Current"
        if not root.is_dir():
            root = bundle
        info = root / "Resources/Info.plist"
    else:
        root = bundle / "Contents/MacOS"
        info = bundle / "Contents/Info.plist"
    name = plistlib.loads(info.read_bytes())["CFBundleExecutable"]
    target = (root / name).resolve(strict=True)
    if not target.is_relative_to(bundle.resolve()) or not target.is_file():
        raise ValueError(f"Invalid bundle executable in {bundle}")
    return target


def signing_order(app):
    app = app.resolve(strict=True)
    leaves, containers = [], []
    for directory, dirs, files in os.walk(app, followlinks=False, onerror=fail):
        p = Path(directory)
        dirs[:] = sorted(d for d in dirs if not (p / d).is_symlink())
        if p.suffix in (".app", ".framework", ".xpc", ".appex"):
            containers.append(p)
        for name in sorted(files):
            path = p / name
            if path.is_symlink() or not path.is_file():
                continue
            kind = subprocess.check_output(["file", "-b", str(path)])
            if b"Mach-O" in kind:
                leaves.append(path)
            elif path.suffix in (".node", ".so", ".dylib"):
                raise ValueError(f"Unexpected native module format in {path}")
    # Signing CFBundleExecutable directly seals its container prematurely on Intel.
    entries = {bundle_entry(c) for c in containers}
    if app not in containers or not entries.issubset(set(leaves)):
        raise ValueError("Missing Mach-O bundle entry")
    def order(path):
        return (-len(path.parts), str(path))
    result = sorted(set(leaves) - entries, key=order)
    # A helper can live inside a framework. Its enclosing framework must go last.
    pending = set(containers)
    while pending:
        ready = [p for p in pending if not any(p in q.parents for q in pending)]
        chosen = min(ready, key=lambda p: (p.suffix != ".framework", *order(p)))
        result.append(chosen)
        pending.remove(chosen)
    if result[-1] != app or len(leaves) != len(result):
        raise ValueError("Incomplete signing plan")
    return result


def fail(exc):
    raise exc


if __name__ == "__main__":
    for item in signing_order(Path(sys.argv[1])):
        sys.stdout.buffer.write(os.fsencode(item) + b"\0")
