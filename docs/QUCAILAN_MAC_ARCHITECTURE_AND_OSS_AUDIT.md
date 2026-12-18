# 取菜篮 macOS 版 · 1.0.0-mac
## 架构与开源选型审计

基线为 Windows S3 RC2 源码、封版报告和学科厨房 7.3.0 的桌面启动代码、运行发现文件、课程及素材库路由。Windows 报告中的 3,771 轮压力与 122 项单测只作为回归参照。下表使用十进制 MB，模型按锁表求和，其他为规划预算，实际值由每个架构的构建清单复核。开发工具不装入应用。

|模块|结论|许可和规模|macOS 决策及与 Windows 的差异|
|---|---|---|---|
|桌面壳和 UI|CONSOLIDATE|Electron、React、Vite、Tailwind 为 MIT，壳约 250–400 MB|沿用双主题、实心控件、WebContentsView 隔离网页。原生应用菜单与隐藏内嵌标题栏，左侧保留交通灯位置。篮子矢量生成 iconset 和 ICNS。|
|编解码|ADOPT_DIRECT|FFmpeg LGPL-3.0-or-later，OpenH264 BSD-2-Clause，预算 30–100 MB|双架构分别源码编译共享库。参考 Vargol 的构建次序，不引入预编译全功能包。启用 version3、shared、videotoolbox、libopenh264，关闭 GPL、nonfree、自动探测和静态库。优先 VideoToolbox，失败后重试 OpenH264。音轨 AAC。用 install_name_tool 改为 @loader_path，签名后检查 buildconf 与全树 otool。|
|采集和分片|KEEP_CUSTOM|应用自有，低于 1 MB|保留授权直链、浏览器接管、明文 HLS。移除 Windows 可执行文件及许可不在白名单内的 yt-dlp。不得绕过受保护内容，禁改系统代理。|
|检测与识别|ADOPT_DIRECT|RapidOCR PP-OCRv4 Apache-2.0，约 16.2 MB。Pix2Text MFD/MFR 1.5 MIT，约 200 MB|使用模型资产本身，按 SHA-256 校验。推理走两架构原生 ONNX Runtime CPU 1.22 MIT，约 30 MB。运行时不下载，不回退系统 OCR。|
|语音与数学后处理|ABSORB_ALGO|sherpa-onnx Zipformer CTC small zh int8 Apache-2.0，约 63 MB。KaTeX MIT，约 2 MB|沿用本地特征提取、CTC 解码与公式生成。Electron 以 Node 模式运行独立常驻进程，无 Python 解释器、系统 PATH 或额外监听端口。禁用公式信任。损坏后丢弃会话，恢复文件后重新验签。|
|PDF 和办公文档|CONSOLIDATE|pdfjs-dist Apache-2.0，pdf-lib MIT，fflate MIT，约 5–12 MB|隔离 worker 渲染，选区可转 OCR，遮挡页栅格化重建，未处理页可重排。Office 从文档内部提取本地图片。排除 MuPDF。|
|网页正文|ADOPT_DIRECT|Mozilla Readability Apache-2.0，Turndown MIT，低于 1 MB|复制 DOM 后去噪，Markdown 与受限下载的本地插图成组。网页进程不接触主进程文件权限。|
|波形与切题|CONSOLIDATE|wavesurfer.js BSD-3-Clause，低于 1 MB，静音算法自有|复用本地 PCM 峰值和已有多区间拖动，波形渲染不重复解码长音频。依据静音阈值切段，导出编号音频。|
|送菜和恢复|KEEP_CUSTOM|自有 TypeScript，Node SQLite，低于 1 MB|继承流式 STORE、ZIP64、CRC32、SHA-256 和 skdish v1。UTF-8、LF、无 BOM。文件系统名 NFC 后折叠比较，避免 APFS 分解名重复。禁止设备名、越界、符号链接、加密与重复项。|
|智能助手与 MCP|KEEP_CUSTOM|自有协议层，低于 1 MB。SDK MIT 仅联调|默认关闭。凭据由 Keychain safeStorage 地址绑定，换址删除，解密失败返回提示。stdio 命令使用包内可执行文件和脚本绝对路径。五项工具取权限交集并实时检查，敏感操作交给桌面确认。|
|应用封装|ADOPT_DIRECT|electron-builder、create-dmg 均 MIT，产物开销约 1–5 MB|按架构构建目录，分别配置主程序与继承 entitlements。沙箱安全、跳过 Jenkins 美化流程，必要时用 hdiutil 制作磁盘映像。无开发者证书时采用本地 ad hoc 签名，不声称已公证。|

## 路径、边界与故障模型

- 用户数据位于 Application Support，绝不写安装目录。外部程序用资源目录下的无后缀文件，动态库仅解析包内相对路径或系统框架。macOS 自带的临时目录别名在创建测试根时规范化，不放宽收件树逐层 lstat 检查。
- 每个旧件备份须为普通文件并匹配 before 摘要，未知状态只记录待核查。目标已被编辑时逐件隔离，其他件继续补偿。排他锁记录实例、主机摘要、进程、启动时间与事务号。空锁需先核对再隔离。图文组按正文及插图共同指纹选择目录，重投不得错配。
- 仅从选定的运行描述或本机受信目录发现厨房，校验进程、端口、API 版本、工作区和目录类型。在回环地址上读取 /api/health、/api/status、/api/lessons。新课使用暂时标题标记，向 02_加工素材库 投递，/api/library/reindex 确认后再完成事务。接收端失联保留日志。
- 窗口关闭、before-quit、window-all-closed、SIGINT 与 SIGTERM 汇入一次清理流程。停止接单，取消任务，终止进程组，限时升级信号，等待暂存与日志落地，SQLite checkpoint 后退出。强杀后通过持久日志恢复。
- Git 只允许审核过的源码、文本配置和合成测试脚本。推送钩子遍历提交历史，拒绝私钥、凭据、用户目录、教学文件、模型和归档。模型仅在构建缓存和应用资源中出现。测试报告与截图走独立制品。
- 上游以 [FFmpeg](https://ffmpeg.org/legal.html)、[OpenH264](https://github.com/cisco/openh264)、[RapidOCR](https://github.com/RapidAI/RapidOCR)、[Pix2Text](https://github.com/breezedeus/Pix2Text)、[Zipformer](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)、[ORT](https://github.com/microsoft/onnxruntime) 为准。需保留对应源码、构建脚本、替换共享库的权利、Chromium 和模型通知。Apple 签名、公证、字体、编解码专利与再分发仍需人工核准。
