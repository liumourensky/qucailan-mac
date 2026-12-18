"""Fetch only pinned runtime resources, validating both containers and selected members."""
import hashlib, json, os, shutil, subprocess, sys, tarfile, tempfile, zipfile
from pathlib import Path
ROOT = Path("vendor")
LOCK = json.loads(Path("docs/ASSET_LOCK.json").read_text(encoding="utf-8"))
ASR = "sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16"
def digest(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()
def get(url, dst, sha):
    if dst.exists() and digest(dst) == sha:
        return
    if "--offline" in sys.argv:
        raise ValueError("Missing or damaged " + dst.name)
    dst.parent.mkdir(exist_ok=True, parents=True)
    temp = dst.with_suffix(".download")
    subprocess.run(["curl","--fail","-sSL","--proto","=https","--retry","4","-o",str(temp),url],check=True)
    if digest(temp) != sha:
        raise ValueError("Digest mismatch " + dst.name)
    temp.replace(dst)
for name, item in LOCK.items():
    dst = ROOT / name
    if dst.is_file() and not dst.is_symlink() and digest(dst) == item["sha256"]:
        continue
    dst.parent.mkdir(exist_ok=True,parents=True)
    if "--offline" in sys.argv:
        raise ValueError("Invalid cached file " + name)
    if "/mfd/" in name:
        get("https://huggingface.co/breezedeus/pix2text-mfd-1.5/resolve/f470a885e0fca1d3d2bfa2a54991db7ae01f1861/pix2text-mfd-1.5.onnx",dst,item["sha256"])
    elif "/mfr/" in name:
        get("https://huggingface.co/breezedeus/pix2text-mfr-1.5/resolve/1cef9f0bdcd6a4c63df7de1311fb0894593340cc/"+dst.name,dst,item["sha256"])
    elif name.endswith("keys.txt"):
        get("https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/release/2.7/ppocr/utils/ppocr_keys_v1.txt",dst,item["sha256"])
    else:
        if "/rapid/" in name:
            wheel=ROOT/"rapid.whl"
            get("https://files.pythonhosted.org/packages/ba/12/1e5497183bdbe782dbb91bad1d0d2297dba4d2831b2652657f7517bfc6df/rapidocr_onnxruntime-1.4.4-py3-none-any.whl",wheel,"971d7d5f223a7a808662229df1ef69893809d8457d834e6373d3854bc1782cbf")
            with zipfile.ZipFile(wheel) as z:
                data=z.read("rapidocr_onnxruntime/models/"+dst.name)
        else:
            bundle=ROOT/"asr.tar.bz2"
            get("https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"+ASR+".tar.bz2",bundle,"6a71c0cc442ba85ac1455ca23e4561e2a1ef18e55269a184a649d54e9cd0524c")
            with tarfile.open(bundle) as z:
                member=next(m for m in z.getmembers() if m.isfile() and m.name.endswith("/"+dst.name))
                data=z.extractfile(member).read()
        if hashlib.sha256(data).hexdigest()!=item["sha256"]:
            raise ValueError("Bad model "+name)
        dst.write_bytes(data)
print("Verified",len(LOCK),"model assets",sum(row["bytes"] for row in LOCK.values()),"bytes")

