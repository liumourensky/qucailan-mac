# 取菜篮 · macOS

桌面端教学素材工作台，版本 1.0.0-mac。[RC1 预发布](https://github.com/liumourensky/qucailan-mac/releases/tag/v1.0.0-mac-rc1) 供隔离试用，采用 ad hoc 签名，尚未通过 Apple 公证。测试材料由脚本生成。模型与预编译应用不进入 Git 历史。

## 本地开发

使用 macOS 原生架构、Xcode Command Line Tools、pkg-config、Node 24、pnpm 11.25.0 与 Python 3.12。Python 只用于构建和验收。首次构建需要联网获取依赖。

```sh
git config core.hooksPath .githooks
pnpm install --frozen-lockfile --ignore-scripts
python3 scripts/models.py
pnpm check
pnpm test
pnpm build
bash scripts/media.sh
pnpm package
bash scripts/dmg.sh
```

生成的应用位于 out/image，磁盘映像与压缩包位于 release。离线重建使用已填充的 pnpm 存储和 vendor 缓存，详见 scripts/offline.sh。应用数据位于当前用户的 Library/Application Support/Qucailan，原件与成品分开存储。首次使用先导入合成样本。浏览器支持合法授权直链、明文 HLS 和站点自身下载。音频使用 AAC/M4A，字幕单独导出。

## 送菜与撤销

从菜篮子选择素材，生成预检单，核对原件、课题、重复项与覆盖动作后再提交。可导出 skdish v1 离线包，也可连接已启动的学科厨房。自动发现失败时选择该实例的 runtime.json。发生失联或备份损坏时，保留收件目录、暂存与应用数据。重启原服务并核对工作区，再从恢复入口重试。不要手工删除锁和日志。

## 助手和权限

DeepSeek 默认关闭。启用前核对服务地址与授权范围。WorkBuddy 从设置复制 stdio 配置，命令指向正在运行的取菜篮应用。仅读取明确授权的素材。prepare_topic 和 export_delivery_bundle 仍需桌面确认。规则文件损坏时拒绝工具请求。

## 验收

[架构和许可审计](docs/QUCAILAN_MAC_ARCHITECTURE_AND_OSS_AUDIT.md) · [工作流](.github/workflows/mac.yml)

每次推送前用仓库钩子检查所有可达提交。默认分支的工作流在同一台 macOS 15 主机顺序执行第 1 至 11 轮，然后在最新 Apple Silicon 系统及 Intel 主机交叉复验。任何步骤失败均阻断后续验收。仅调整文档或发布配置时运行静态检查。完整验收通过后，分发作业按 Apple 凭据配置决定是否签名公证。

[双端真机验收单](docs/MACOS_V1_MANUAL_ACCEPTANCE.md) · [Developer ID 与公证指南](docs/APPLE_NOTARIZATION_GUIDE.md) · [RC1 验收基线](https://github.com/liumourensky/qucailan-mac/actions/runs/50231722265)
