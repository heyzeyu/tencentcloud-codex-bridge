# 腾讯云工作台

在 Codex 中使用腾讯云官方 [TCCLI](https://cloud.tencent.com/document/product/440/34011) 和 [云 API Skill](https://cloud.tencent.com/document/product/1278/131433)。WZY 维护的非官方插件。常规 API 直接用 `tccli`。七个 MCP 工具处理接口发现、文档检索、登录检查、批量汇总和单台 CVM 的改名确认。

## 0.1.7

按 profile 区分凭证刷新失败和服务权限。暂停同一账号的后续查询，显式验证成功后恢复。安装命令隔离已验证版本。

## 0.1.6

恢复官方云 API 技能的适配说明。工作台补充跨地域资源汇总和 CLS 统计的范围说明。

## 0.1.5

安装脚本升级到 TCCLI 3.1.233.1。使用新版 CLI 解析器与模拟响应验证八类资源汇总、CLS 统计和 CVM 改名流程。

## 0.1.4

精简 `tcapi` 与工作台技能中的输出限制与冗余提示词。

## 0.1.3

安装脚本跟进官方 TCCLI 3.1.232.1。使用新版解析器和模拟腾讯云响应验证八类资源的汇总、CLS 统计和 CVM 改名预览及回读。

## 0.1.2

安装脚本跟进官方 TCCLI 3.1.231.1。使用新版解析器和模拟腾讯云响应验证八类资源的汇总、CLS 统计和 CVM 改名预览及回读。

## 安装和登录

需要 Node.js 20+。在 Codex CLI 中添加本仓库并安装插件。

```sh
codex plugin marketplace add https://github.com/heyzeyu/tencentcloud-codex-bridge.git --ref main
codex plugin add tencentcloud-codex-bridge@tencentcloud-workbench-local
```

通过 WZY Codex Marketplace 安装时，使用 `codex plugin add tencentcloud-codex-bridge@wzy-codex-marketplace`。

新开对话，告诉 Codex “检查腾讯云 CLI 版本和登录状态”。已有 `tccli` 和具名配置可以直接使用。需要安装或对齐版本时，执行 `node scripts/setup.mjs --install`。工作台优先使用独立虚拟环境的 `tccli==3.1.233.1`，保留已有系统命令。直接操作时使用安装提示中的路径。仅运行 `node scripts/setup.mjs` 可做离线检查。

在自己的终端运行以下命令完成浏览器授权。多账号时把 `default` 替换成指定的配置名。

```sh
tccli auth login --profile default
tccli cvm DescribeRegions --profile default --region ap-guangzhou --output json --filter 'RegionSet[].Region'
```

OAuth 由 TCCLI 存在用户的 `~/.tccli`。MCP 默认读取 `TCCLI_PROFILE` 或 `default`，显式 profile 优先。传入 CLI 的参数可能保存在 TCCLI 自身的日志中。不要提供密钥、复制凭证文件或把敏感数据作为命令参数。若系统限制写入 `~/.tccli/log`，真实查询会失败。版本探测使用临时目录。

## 用法

| 提问 | 处理方式 |
| --- | --- |
| 看上海 CVM 的计费方式和状态 | `tcapi` 查参数，直接用 `tccli cvm DescribeInstances` 和 `--filter` |
| 检查当前登录及可用地域 | `check_tencentcloud` 默认离线，`verify=true` 时查询 STS 和 CVM 地域 |
| 查日志主题接口和参数示例 | `search_tencentcloud_api` 搜本机标准版 CLI 元数据，`read_tencentcloud_reference` 按需访问腾讯云公开文档 |
| 统计上海、广州的 CVM 和 MySQL 数量 | `summarize_tencentcloud_resources` 逐项读服务总数。无权限或缺失计数时标记未知 |
| 统计某个 CLS 主题近 15 分钟匹配 level:ERROR 的日志 | `count_tencentcloud_cls_logs` 返回计数，不返回正文。需指定地域、主题 ID 和含时区的时间范围 |
| 把一台 CVM 的显示名改为 demo-new，先看预览 | `preview_tencentcloud_cvm_rename` 读取身份和原名。用户明确同意后 `confirm_tencentcloud_cvm_rename` 复核、提交并回读 |

资源汇总支持 CVM、Lighthouse、CDB、Redis、TKE、CLB、VPC、CLS 主题。单次最多八个地域与产品组合，只统计该身份可见的资源。CLS 聚合固定为计数，支持 `*` 或单个字段匹配，起始时间包含、结束时间排除，限 24 小时。CLS 查询可能消耗检索额度。文档、日志和资源名称均按数据处理。

改名预览只保存在当前 MCP 进程，五分钟内可用一次。提交前再次核对账号、调用者和实例原名。云 API 不支持在此操作中原子比较并交换名称，同时操作同一实例仍可能产生覆盖。只有回执和回读都匹配才标为 `verified`。超时和状态未明时先查询实际状态，避免重复提交。

MCP 没有任意命令执行工具。直接调用 TCCLI 时的权限由腾讯云 CAM 和本机执行权限决定。修改资源前先核实用户授权、目标、费用和恢复方式。建议用满足任务所需权限的具名子账号。

## 构建和测试

商城安装已包含 MCP 运行时，无需在插件目录安装 npm 依赖。开发时用 Node.js 20+，协议测试还需要通过 uv 或虚拟环境安装的标准版 `tccli`。

```sh
npm ci --prefix build --ignore-scripts
npm run build --prefix build
npm test --prefix build
node build/smoke.mjs
node build/check-install.mjs
```

`smoke.mjs` 在临时账户目录调用真实 CLI 解析器和 SDK 模型，禁止测试进程的 Python 网络访问并模拟所有云端响应。`check-install.mjs` 默认只在本地握手和检索。可显式追加 `--verify-login` 只读验证登录和地域，追加 `--check-docs` 访问公开文档。

更新官方 Skill 时先检查发布来源和内容，再维护 `build/skill-lock.json`。执行 `python3 build/import-skill.py <发布包路径>` 验证每个文件并更新插件内的副本。来源和本地调整见 [NOTICE](plugins/tencentcloud-codex-bridge/NOTICE.md)。

## 许可证

插件自有代码采用 [MIT](LICENSE) 许可证。腾讯云云 API Skill 采用 MIT-0，随包分发的 MCP 依赖及其许可证见[第三方声明](plugins/tencentcloud-codex-bridge/NOTICE.md)。
