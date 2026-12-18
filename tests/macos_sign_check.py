"""Check the actual signing plan on a small Electron-shaped fixture and test permission scope."""
from pathlib import Path
import plistlib
import tempfile
from unittest.mock import patch
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'scripts'))
from macos_sign_plan import signing_order

rights = plistlib.loads((root/'build/macos/entitlements.plist').read_bytes())
assert rights == {'com.apple.security.cs.' + key: True for key in (
    'allow-jit', 'allow-unsigned-executable-memory', 'disable-library-validation')}
with tempfile.TemporaryDirectory() as tmp:
    app = Path(tmp).resolve()/'取菜篮 测试.app'
    framework = app/'Contents/Frameworks/Electron Framework.framework'
    helper = app/'Contents/Frameworks/取菜篮 Helper (GPU).app'
    def make(path, data=b'fixture'):
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(data)
        return path
    for bundle in (app, helper, framework):
        if bundle == framework:
            binary = bundle/'Versions/A'/bundle.stem
            info = binary.parent/'Resources/Info.plist'
        else:
            binary = bundle/'Contents/MacOS'/bundle.stem
            info = bundle/'Contents/Info.plist'
        make(binary)
        make(info, plistlib.dumps({'CFBundleExecutable':bundle.stem}))
    if sys.platform != 'win32':
        (framework/'Versions/Current').symlink_to('A')
        (framework/framework.stem).symlink_to('Versions/Current/'+framework.stem)
    else:
        make(framework/'Resources/Info.plist', info.read_bytes())
        make(framework/framework.stem)
    leaves = [make(app/'Contents/Resources'/name) for name in (
        'ort/onnxruntime_binding.node', 'ort/libonnxruntime.dylib', 'bin/ffmpeg', 'bin/module.so')]
    leaves.append(make(framework/'Versions/A/Helpers/app_shim_loader'))
    def identify(cmd):
        return b'XML' if cmd[-1].endswith('.plist') else b'Mach-O 64-bit'
    with patch('subprocess.check_output', side_effect=identify):
        order = signing_order(app)
    assert order[-3:] == [framework, helper, app]
    assert set(leaves).issubset(order[:-3]) and len(order) == len(set(order))
    assert not any('Contents/MacOS/' in p.as_posix() for p in order)
print('PASS Electron framework, helper, native leaves, bundle entries and entitlement scope')
