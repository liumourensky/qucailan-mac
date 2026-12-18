from pathlib import Path
import os, subprocess as sp,sys
root=Path(sys.argv[1]).resolve()
for p in root.iterdir():
    if p.is_symlink() or p.suffix not in ("",".dylib",".node"):
        continue
    def run(*args):
        sp.run([*args,str(p)],check=True)
    deps=sp.check_output(["otool","-L",p],text=True).splitlines()[1:]
    if p.suffix==".dylib":
        run("install_name_tool","-id","@loader_path/"+p.name)
        deps=deps[1:]
    for dep in deps:
        old=dep.strip().split(" (compatibility")[0]
        if old.startswith(("/System/Library/","/usr/lib/")):continue
        target=root/Path(old).name
        if not target.is_file() or target.resolve().parent!=root:
            raise ValueError("Non-bundled library "+old)
        new="@loader_path/"+target.name
        if new!=old:run("install_name_tool","-change",old,new)
    run("codesign","--force","--sign","-","--timestamp=none")

