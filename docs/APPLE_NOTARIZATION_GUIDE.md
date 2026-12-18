# 取菜篮 macOS 签名和公证指南

[RC1](https://github.com/liumourensky/qucailan-mac/releases/tag/v1.0.0-mac-rc1) 固定在 `100296773bdcd94d335b9e15c0d6f746475f0d21`。该版本为 ad hoc 签名。以下流程只为后续 main 构建生成新文件，不改 RC1 的标签、附件和摘要。

## 一次配置两端共用的签名材料

同一授权 Apple Developer 团队可复用学科厨房 macOS 的 **Developer ID Application** 证书及其私钥，以及具有公证权限的 App Store Connect 团队 API 密钥。核对团队、证书有效期与吊销状态。不要使用 Installer 证书或个人 API 密钥替代。

GitHub 不允许跨仓读回已有 Secret。由管理员使用原始受控备份，在[本仓库 Actions Secrets](https://github.com/liumourensky/qucailan-mac/settings/secrets/actions) 逐个创建下表同名值。若本地已登录 gh，也可使用下方命令。无需改变学科厨房仓库或其配置。不要把值写入代码、聊天、工单、命令历史或公开日志。

|名称|填写内容|
|---|---|
|`APPLE_DEVELOPER_ID_P12_BASE64`|从钥匙串访问导出的含私钥、仅一份有效身份的加密 p12，以单行 Base64 表示|
|`APPLE_DEVELOPER_ID_P12_PASSWORD`|导出 p12 时的密码|
|`APPLE_ASC_ISSUER_ID`|App Store Connect 团队密钥的 Issuer ID|
|`APPLE_ASC_KEY_ID`|匹配 p8 的 Key ID|
|`APPLE_ASC_PRIVATE_KEY`|原始 p8 文件的完整多行文本，保留首尾行和真实换行，不做 Base64 编码|

在可信 Mac 的终端中，将 `P12_FILE` 和 `P8_FILE` 指向仓库外受控文件。交互输入其余值，避免把密码写进命令行。

```bash
repo=liumourensky/qucailan-mac
base64 -i "$P12_FILE" | tr -d '\n' | gh secret set APPLE_DEVELOPER_ID_P12_BASE64 --repo "$repo"
gh secret set APPLE_DEVELOPER_ID_P12_PASSWORD --repo "$repo"
gh secret set APPLE_ASC_ISSUER_ID --repo "$repo"
gh secret set APPLE_ASC_KEY_ID --repo "$repo"
gh secret set APPLE_ASC_PRIVATE_KEY --repo "$repo" < "$P8_FILE"
gh secret list --repo "$repo"
```

## 运行与产物

1. 审核 main 上的发布代码与依赖，限制默认分支写权限。打开 [macOS 验收](https://github.com/liumourensky/qucailan-mac/actions/workflows/mac.yml)，选择 Run workflow 和 main。保持 `create_draft` 关闭即可先取制品。应用代码推送同样执行完整验收。仅发布配置和文档变更运行轻量检查。
2. 12 轮验收仍使用临时签名。通过后，各架构独立下载本次构建的 ZIP。五项齐备时分发作业自动导入临时钥匙串，调用 `bash scripts/macos_sign_and_notarize.sh arm64` 或 `x64`。任一缺失会明确打印跳过并保留原 ad hoc 包。已提供但错误、证书无效、签名失败、公证拒绝或两架构状态不一致均阻断分发，不静默降级。
3. 脚本从 Info.plist 识别各包主程序，扫描实际 Mach-O，先处理 ONNX、媒体库、独立可执行文件等，再签嵌套 framework、Helper 和外层应用。每个包的主程序随其容器签署，避免 Intel 提前封签。仅使用 `build/macos/entitlements.plist` 的三个运行时例外。只将证书与密钥写入独立临时目录，退出时清除临时钥匙串并恢复搜索列表。
4. 临时 ZIP 经 notarytool 接受后装订应用，重新生成 ZIP 并用已装订应用制作 DMG。单独签署、公证和装订 DMG，回挂校验内部应用。检查 `notarized-arm64`、`notarized-x64` 以及各自的 SHA256SUMS.txt。`packages-*` 为验收阶段的临时签名包。签名会改变摘要。
5. 仅在两个架构均公证成功且手工选择 `create_draft` 时，工作流会尝试创建新的 `v1.0.0-mac` 未发布草稿。不会替换已有版本或自动公开。先完成[双端真机验收](MACOS_V1_MANUAL_ACCEPTANCE.md)和法务复核，再决定是否正式发布。

## 被拒时取回公证日志

从失败步骤抄录对应的 **submission ID**，应用临时 ZIP 和 DMG 分别有一个。以同一团队的密钥在可信 Mac 本地查询，保留诊断日志在仓库外。将 `SUBMISSION_ID`、`P8_FILE`、`KEY_ID` 与 `ISSUER_ID` 设置为对应值。

```bash
xcrun notarytool log "$SUBMISSION_ID" --key "$P8_FILE" --key-id "$KEY_ID" --issuer "$ISSUER_ID" > notary-log.json
codesign --verify --deep --strict --verbose=2 "$APP"
codesign -d --entitlements :- "$APP"
xcrun stapler validate "$APP"
xcrun stapler validate "$DMG"
spctl -a -vvv -t exec "$APP"
spctl -a -vvv -t open --context context:primary-signature "$DMG"
```

按日志的 `issues[].path`、架构与报错逐项定位。缺签时检查原生模块、Helper、Framework、时间戳和 Hardened Runtime。身份无效先检查证书私钥配对和 Apple 中间证书。出现资源变更时检查签后改写或 Finder 元数据，重新从干净构建签署。禁止用扩大调试权限或清除隔离属性替代签名复核。装订失败时核对提交状态和文件摘要，必要时等待票据同步再复验。
