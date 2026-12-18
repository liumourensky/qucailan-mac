import hashlib, json, os, shutil, subprocess, tempfile, zipfile
from pathlib import Path

with tempfile.TemporaryDirectory(prefix="大包测试-") as job:
    folder = Path(job)
    assert shutil.disk_usage(folder).free > 12 * 1024 ** 3
    script = Path(__file__).with_name("large-bundle.mjs")
    result = json.loads(subprocess.check_output(["node", "--max-old-space-size=128", script],
                        env=dict(os.environ, QCX_LARGE_TMP=job)))
    with zipfile.ZipFile(folder / "sample.skdish.zip") as z:
        manifest = json.loads(z.read("delivery-manifest.json"))
        lines = z.read("SHA256SUMS.txt").decode().splitlines()
        assert len(lines) == 3 and z.infolist()[-1].header_offset > 2 ** 32
        assert z.infolist()[2].file_size > 2 ** 32
        for line in lines:
            expected, name = line.split("  ", 1)
            with z.open(name) as f:
                assert hashlib.file_digest(f, "sha256").hexdigest() == expected
        assert manifest["oxum"]["bytes"] == result["payloadBytes"]
        result.update(pythonCRC=True, pythonSHA256=True, zip64Size=True, zip64Offset=True)
assert not folder.exists()
result["removed"] = True
print(result)
(Path(os.environ["QCX_SHOTS"]) / "large.json").write_text(json.dumps(result), encoding="utf8")
assert result['maxRSSKiB'] < 160 * 1024
