"""Produce an evidence-based archive only after all three macOS jobs have succeeded."""
from pathlib import Path
import os, re, json, hashlib, shutil, zipfile, csv, subprocess

root=Path('collected')
a=root/'evidence-arm64'
b=root/'evidence-macos-latest'
c=root/'evidence-macos-15-intel'
out=Path('final')
out.mkdir()
prefix='取菜篮-v1.0.0-mac-'
sha=os.environ['GITHUB_SHA']
run=os.environ['GITHUB_RUN_ID']
url='https://github.com/'+os.environ['GITHUB_REPOSITORY']+'/actions/runs/'
link=url+run
def read(p):
    return p.read_text(encoding='utf-8')
def data(folder,name):
    return json.loads(read(folder/(name+'.json')))
def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()
def put(f,name):
    dest=out/name
    dest.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(f,dest)
def write(name,s):
    (out/name).write_text(s,encoding='utf-8',newline='\n')
def archive(name,files):
    with zipfile.ZipFile(out/name,'w',compression=zipfile.ZIP_DEFLATED) as z:
        for f,rel in sorted(files):
            assert f.is_file() and not f.is_symlink()
            z.write(f,rel)
jobs=json.loads(read(Path('jobs.json')))['jobs']
def job(name):
    j=next(x for x in jobs if x['name']==name and x['conclusion']=='success')
    return j
arm=job('01–11 · macOS 15 arm64')
latest=job('12 · macos-latest')
intel=job('12 · macos-15-intel')
def step(j,n):
    s=next(x for x in j['steps'] if x['name'].startswith(n+' ') and x['conclusion']=='success')
    return link+'/job/'+str(j['id'])+'#step:'+str(s['number'])+':1'
for n in range(1,12):
    assert 'PASS %02d'%n in read(a/('%02d.txt'%n))
for d in (b,c):
    assert 'PASS 12' in read(d/'12.txt') and 'PASS cross' in read(d/'cross.txt')
for d in (a,b,c):
    audit=data(d,'privacy')
    assert audit['scan']=='PASS' and audit['revision']==sha and audit['violations']==0
    assert all(x['pass'] for x in data(d,'studio')['checks'])
    assert all(x['exit']==0 and not x['ports'] and not x['residual'] and x['proxyUnchanged'] for x in data(d,'shutdown'))
    assert len(data(d,'shutdown'))==4
    assert all(x['integrity']=='ok' and not x['fk'] for x in data(d,'kitchen')['summary'].values())
    assert not re.search(r'libx26[45]|--enable-(gpl|nonfree)|/opt/homebrew|/usr/local|libpostproc',read(d/'otool.txt')+read(d/'buildconf.txt'),re.I)
signed = {cpu for cpu in ('arm64','x64') if (root/('notarized-'+cpu)).is_dir()}
if signed and len(signed) != 2:
    raise RuntimeError('Refusing a mixed ad-hoc and Developer ID release')
for cpu in ('arm64','x64'):
    packages = root/(('notarized-' if signed else 'packages-')+cpu)
    if signed:
        subprocess.run(['shasum','-a','256','-c','SHA256SUMS.txt'],cwd=packages,check=True)
    for suffix in ('.dmg','.zip'):
        name=prefix+cpu+suffix
        put(packages/name,name)
src=prefix+'源码.zip'
put(root/'packages-x64'/src,src)
with zipfile.ZipFile(out/src) as z:
    assert z.comment.decode()==sha
    paths=subprocess.check_output(['git','ls-tree','-r','--name-only','-z',sha]).decode().strip('\0').split('\0')
    assert sorted(paths)==sorted(x.filename for x in z.infolist() if not x.is_dir())
    for path in paths:
        buf=z.read(path)
        assert b'\0' not in buf and buf==Path(path).read_bytes()
        buf.decode('utf8')
for name in ('LICENSES_AUDIT.csv','THIRD_PARTY_NOTICES.txt'):
    put(a/name,name)
doc='docs/QUCAILAN_MAC_ARCHITECTURE_AND_OSS_AUDIT.md'
put(Path(doc),Path(doc).name)
put(a/'privacy.json','privacy.json')
shots=[(f,'screenshots/'+f.name) for f in a.glob('*.png')]
names={f.stem for f,_ in shots}
required={'traffic','paper-1020','night-1020','preflight','receipt','permissions','image','timeline','conflict-log','audio','pdf','ocr','silence'}
assert not required-names, required-names
archive('screenshots.zip',shots)
archive('evidence.zip',[(f,str(f.relative_to(root))) for d in (a,b,c) for f in d.rglob('*') if f.is_file() and (d!=a or f.suffix!='.png')])
t=data(a,'endurance')
trials=sorted([json.loads(v) for v in read(a/'trials.jsonl').splitlines()],key=lambda r:r['seed'])
assert len({v['seed'] for v in trials})==31 and t['rounds']==sum(x['rounds'] for x in trials)>=3000
z=data(a,'large')
assert z['zipBytes']>2**32 and z['maxRSSKiB']<160*1024 and z['pythonSHA256'] and z['pythonCRC']
mcp=[v['ms'] for v in data(a,'mcp-sdk')]
assert len(mcp)==3 and max(mcp)<2000
layout=data(a,'layout')
assert all(x['pass'] for x in layout)
gate=data(a,'gate')
assert len(gate)>=17 and all(x['pass'] for x in gate)
ocr=data(a,'engines')
cold=data(a,'cold')
studio=data(a,'studio')
joined=data(a,'joined')
proof=data(a,'privacy')
offline=data(c,'offline')
units=int(re.search(r'^# pass (\d+)',read(a/'unit.log'),re.M)[1])
otool=[read(d/'otool.txt').count('file ') for d in (a,b,c)]
oslist=[read(d/('01.txt' if d==a else '12.txt')).splitlines()[0].split(' / ')[1] for d in (a,b,c)]
issues=json.loads(read(Path('docs/ci-history.json')))
rounds=[
f"类型检查、{units} 项单测零跳过、构建与许可审计。隐私扫描覆盖 {proof['trees']} 棵树、{proof['blobs']} 个不同文件对象，命中 0。",
"设备名、禁用字符、纯空格、长中文、Emoji、NFD/NFC 碰撞、组合路径与惰性标记。见 boundaries.log。",
f"{t['rounds']} 轮，接受 {t['accepted']}，取消 {t['aborted']}，幂等跳过 {t['skipped']}，另有 {t['repaired']} 次修复、{t['retries']} 次重投。逐批明细见下表。",
f"ZIP64 实包 {z['zipBytes']:,} 字节，峰值 RSS {z['maxRSSKiB']:,} KiB（{z['maxRSSKiB']/1024:.2f} MiB）。Python 独立校验 CRC、SHA-256，通过恶意包及 RC2 样包断言。",
f"清空 PATH，阻断域名解析，词表损坏拒绝并恢复。合成公式 {ocr['formula'][0]['text']}，离线语音转写见 engines.json。视频转码、提音轨及取消清理通过。",
f"工作台 {len(studio['checks'])} 项断言，原件逐件摘要未变。拼接 {joined['joined']['format']['duration']} 秒，静音切出三题，PDF 重开遮挡区全白。",
f"回环网关 {len(gate)} 项，损坏密文、模拟 Keychain 不可用、换址清密、备份剔除。MCP SDK 3 次握手 {', '.join(str(x) for x in mcp)} ms，五工具授权、损坏规则、二次确认和运行中撤权通过。",
f"ad hoc 签名，深度严格校验。图标、Info.plist、entitlements、DMG 挂载、中文空格目录冷启动通过。交通灯坐标 {cold['traffic']['x']}, {cold['traffic']['y']}。",
f"挂载副本双主题、1020 × 640、弹窗与顶栏几何等 {len(layout)} 组布局，{len(shots)} 张主机截图。无页面错误、控制台 error 或渲染器崩溃。",
"模拟学科厨房 7.3.0 回环接口，建课、追加、接收端中断、恢复、重复新增 0。两库 integrity_check 均为 ok，外键违规 0。",
"覆盖强杀对照完整、缺失、损坏备份，另测取消。四次活动退出均为 0，子进程、端口、暂存、锁与 WAL 归零，代理快照一致。",
f"复用 arm64 镜像、独立构建 x64，分别挂载冷启动、离线编辑、送菜、中断恢复与退出。Intel 在新目录离线重建，{offline['files']} 项 dist 文件逐字节一致。"
]
signing = ('分发包已通过 Developer ID 签名、Apple 公证与装订。12 轮功能验收基于签名前的 ad hoc 构建。请另做隔离下载真机复验与法务复核。'
           if signed else '双架构均为 ad hoc 签名，未经 Developer ID 签名与 Apple 公证。')
report=f"""# 取菜篮 macOS 版 v1.0.0-mac 验收记录

**内部隔离试用 GO，面向公众正式分发 NO-GO。** {signing} 仅供内部评审。

[本次工作流]({link}) · [源码提交](https://github.com/{os.environ['GITHUB_REPOSITORY']}/commit/{sha}) · {sha}

一条工作流分十二轮。前十一轮在 {oslist[0]} 顺序执行，末轮由 {oslist[1]} 与 {oslist[2]} 两个作业共同完成。所有夹具在测试期间生成。下表链接直达对应作业步骤。

|轮次|结论|证据摘要|
|---|---|---|
"""
for i,label in enumerate(rounds,1):
    mark=f"[PASS]({step(arm,str(i).zfill(2))})" if i<12 else f"[PASS arm64]({step(latest,'12')}) / [PASS x64]({step(intel,'12')})"
    report+=f"|{i:02}|{mark}|{label}|\n"
report+=f"""
## 文件、事务与恢复

固定样包 SHA-256 为 63147c0ad8b2837e24a4426761ac14ca58624f72fffde1918f88256bbd4d1e22。本地用 Windows RC2 与迁移版源码互读、分别打包并对比字节。Runner 以相同合成输入核对固定摘要。没有向公有仓上传 Windows 应用或真实材料。

随机压力使用隔离目录。下列合计中，接受、取消和跳过构成轮数，其他列记录同轮内的额外操作。覆盖后强杀、备份异常、符号链接、外部写入、孤锁、空日志、零字节、图文冲突另有定向用例，未计入随机轮数。未发现丢数、错图或误清恢复日志。

|种子|轮数|接受|取消|跳过|修复|重投|打包|文件核对|
|---|---:|---:|---:|---:|---:|---:|---:|---:|
"""
for row in trials+[dict(t,seed='合计')]:
    report+='|'+'|'.join(str(row[k]) for k in ['seed','rounds','accepted','aborted','skipped','repaired','retries','packs','checks'])+'|\n'
report+=f"""
## 依赖、签名与复建

FFmpeg 7.1.2 共享构建采用 LGPLv3 或后续版本，启用 version3、shared、videotoolbox、libopenh264，关闭 GPL、nonfree 与静态构建。编码优先 VideoToolbox，失败重试 OpenH264。测试机未承诺具有硬件编码器。音频导出 AAC/M4A，支持单独导出字幕，未集成硬字幕压制库。采集保留授权直链、明文 HLS 和网页官方下载，移除 yt-dlp。

三台主机依次检查了 {otool[0]}、{otool[1]}、{otool[2]} 个 Mach-O 文件。包内未检出禁用的 x264、x265、GPL 构建开关或 Homebrew 路径。生产清单、原生库与模型摘要详见 LICENSES_AUDIT.csv。FFmpeg 的 LGPL 文本引用 GPL 条款，随附的条款文本用于履行许可义务。

evidence.zip 中的 evidence-arm64、evidence-macos-latest、evidence-macos-15-intel 保存逐机检查结果。查阅 buildconf.txt、ffmpeg-license.txt、otool.txt、signature.txt、entitlements.plist、privacy.json、large.json、studio.json、layout.json、kitchen.json 与 shutdown.json。截图另见 screenshots.zip。源码包包含 {len(paths)} 个跟踪文件，经过 UTF-8 与原提交内容比对，未内置依赖、引擎或模型。离线重建需要已校验的本地缓存和工具链，比较范围为运行代码和静态资源。签名和磁盘镜像含生成元数据，不承诺 DMG 字节级复现。dist 清单摘要为 {offline['sha256']}。

## 缺陷台账

|级别|历史运行|原因与处理|复验|
|---|---|---|---|
|P0|本次测试|无已知数据丢失、密钥外泄或禁用库命中|无未关闭项|
"""
for item in issues:
    report+=f"|{item['level']}|[失败 {item['run']}]({url}{item['run']})|{item['fail']}|本次对应门禁通过|\n"
report+="""
P1 表示关键功能或交付阻断，P2 表示兼容、资源或验证工具问题，P3 表示轻微体验问题。未列出的级别无已知未关闭缺陷。

## 放行条件

- 使用已获授权的真实试卷、不同口音听力与长课视频，核对识别率、硬件编码、视听同步、屏幕缩放、交通灯及快捷键。
- 在真实学科厨房与 WorkBuddy 环境中复验权限、备份恢复和接收端协议。付费 DeepSeek API、真实锁定的系统钥匙串需人工联调。
- 正式分发前完成 Developer ID 签名、公证、装订与隔离下载启动检查。第三方模型权重、字体、编解码专利及再分发义务须法务复核。当前自动化审计不替代法律意见。
"""
write('MACOS_12_ROUNDS_QA_REPORT.md',report)
write('SHA256SUMS.txt',''.join(digest(f)+'  '+f.name+'\n' for f in sorted(out.iterdir()) if f.is_file()))
print(read(out/'SHA256SUMS.txt'))
