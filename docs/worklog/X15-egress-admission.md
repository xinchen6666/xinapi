# X15 受管出口来源准入读取优化

- 负责人：lead；开始：2026-12-11 UTC；分支：task/X15-egress-admission
- 前置：当前 main 的受管出口与授权中心；首批前端／Go 优化仍由 Draft PR #24 独立审阅
- 范围：来源存储窄查询合同、PostgreSQL 来源可用性投影与受管发送准入调用、相关架构说明及本轮记录
- 目标：逐次核对当前来源行身份，稳定来源只读取轻量元数据；revision 或物理行推进时解密完整文档并重建仅含节点和版本关联的只读投影
- 完成标准：固定历史版本继续获准；节点撤回、来源 revision 推进及物理行替换即时改变发送资格；来源缺失和存储错误维持拒绝；并发冷读按来源分片合并；缓存估算预算为64 MiB，连接参数与凭据继续由密文持久化拥有
- 验证：执行已有相关回归、格式与严格 Clippy；隔离 PostgreSQL 与自造来源核对暖读取、revision 更新、失败和并发行为；正式测试文件保持原样
- 现状：已从当前 main 建立独立工作树，原目录首页与字典编辑保留。来源表仍由认证密文文档单一持久化；准入投影按 PostgreSQL revision 与物理行身份失效，schema 与迁移集保持原样。

## 实施

- `SubscriptionStore` 提供单节点版本准入查询；受管发送路径通过该合同检查
- PostgreSQL Store 每次读取来源当前 revision 与物理行身份，命中同一身份的准入投影时复用可用节点与节点历史版本映射
- 缓存缺席、revision 推进或物理行替换时，读取并认证完整密文文档，按16分片冷读锁合并同来源并发，再重建投影
- 缓存只含来源/节点/版本标识与可用状态，估算占用上限64 MiB；来源 revision 推进会替换旧投影；认证密文和数据库 schema 沿用现有合同
- 来源 ID 保持规范 UUID 文本精确匹配；可用节点与指定历史版本的节点归属同时成立才准入

## 实际验证

- Rust 1.99.1：gateway-admin 与 gateway-store 的严格 Clippy 通过；整个 backend workspace library `cargo check --workspace --all-features --locked` 通过。相关源文件 Rustfmt 与全 workspace `cargo fmt --check` 通过
- PostgreSQL 18.7 上临时 harness 调用实际 `PgSubscriptionStore` 与 `PgManagedEgressState::authorize`，自造记录通过首次读取／缓存读取、保留历史版本、revision 推进、节点撤回后的发送拒绝、非规范 UUID 与缺失来源处理、16 并发冷读、同 revision 物理行替换后密文元数据重新校验
- 使用 PostgreSQL 角色执行了 `SELECT revision, xmin::text, ctid::text` 的列权限试验，准入身份查询可用
- gateway-admin 现有集成入口 399 项通过
- gateway-store 全量集成入口共529项；Bundle、Pricing、Provider、Proxy 等既有场景执行期间出现失败，整套入口结论记为 partial。专项 PostgreSQL harness 全部通过，正式测试文件保持原样
- Draft PR #25 的 `changes`、`quality`、`cpr_checks` 状态通过；该工作流覆盖项目脚本检查、CPR Python 语法和 Rust 格式，镜像与 New API 检查按范围跳过，不作为 Rust Clippy 或 Store 回归证据
- Draft PR #25 的 `changes`、`quality`、`cpr_checks` 通过；[远端运行](https://github.com/xinchen6666/xinapi/actions/runs/48866371198) 中 CPR 检查覆盖 Python 语法和 Rust 格式，images 与 new-api 检查按变更范围跳过；Rust Clippy 与 Store 回归由本地实测记录
- 全 workspace 严格 Clippy 到 gateway-plugin-runtime 测试辅助代码时，发现现有 `AdminRuntimePorts` fixture 缺少 `engines` 字段；该测试文件保持原样。gateway-admin 与 gateway-store 受影响 crates Clippy、workspace libraries check 均通过
- 真实模型上游、订阅端点、生产实例、长期负载与浏览器运行留待各自阶段；本轮覆盖 CPR 发送准入和 Store

## 发布与交接

当前分支 `task/X15-egress-admission` 已推送并创建 [Draft PR #25](https://github.com/xinchen6666/xinapi/pull/25)，目标 `main`。首批页面与 Go 优化仍独立保存在 [Draft PR #24](https://github.com/xinchen6666/xinapi/pull/24)。PostgreSQL／Redis 验证容器、运行凭据、一次性 harness 和 Cargo 构建缓存已收尾；独立源码工作树保留供审阅与后续接续。
