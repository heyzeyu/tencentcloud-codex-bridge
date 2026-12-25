# 腾讯云工作台的来源

本插件由 WZY 维护。腾讯云未提供或背书本插件。工作台图标为独立绘制的云和终端符号。

- [腾讯云命令行工具](https://github.com/TencentCloud/tencentcloud-cli) 作为独立程序运行。验证版本为 [tccli 3.1.226.1](https://pypi.org/project/tccli/3.1.226.1/)。插件不分发 CLI 二进制、云账号或用户凭证。
- [腾讯云云 API Skill](https://cloud.tencent.com/document/product/1278/131433) 对应 [tencent-adm/tencentcloud-api-skill](https://clawhub.ai/tencent-adm/tencentcloud-api-skill) 发布版 1.0.3，ClawHub 标注 MIT-0。上游入口内的原始版本字段为 1.0.0。导入时按发布包逐文件校验 5 个文件的 SHA-256，适配 Codex 的入口元数据，并在正文前标注本工作台的调用说明。保留上游正文、技能卡和三份参考资料。工作台另提供 `tencentcloud-workbench`。
- MCP 运行时随插件预构建，依赖版本和许可见 [第三方许可](vendor/THIRD_PARTY_NOTICES.txt)。
