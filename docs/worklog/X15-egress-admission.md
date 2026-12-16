# X15 受管出口来源准入读取优化

- 负责人：lead；分支：task/X15-egress-admission
- 前置：当前 main 的受管出口与授权中心；首批前端／Go 优化见独立 Draft PR #24
- 范围：来源存储窄查询合同、PostgreSQL 来源准入投影、受管发送调用、分组成员投影与本日志
- 目标：逐次读取来源行身份；稳定行复用只含准入事实的投影；行身份更新时认证完整文档并重建投影
- 容量：投影估算上限64 MiB，来源数上限128；16个分片锁合并同分片冷读
- 数据边界：来源文档、连接参数与历史继续由现有认证密文持有；数据库 schema 和迁移集沿既有合同

## 实施

- `SubscriptionStore` 增加单节点版本准入查询；`PgManagedEgressState` 发送前逐次调用
- PostgreSQL Store 用 `revision/xmin/ctid` 识别当前来源行；缓存投影只含来源ID、节点ID、节点可用状态及历史版本归属
- 缓存身份匹配时进行只读命中；revision 或物理行替换后读取密文、沿原 AEAD 与元数据规则验证并重建投影
- 分组成员投影的 PostgreSQL 查询补充 `egress_mode` 与 `egress_generation`，保持 Admin 映射拥有现行出口事实

## 后续优化：准入投影和授权来源冻结

- 准入投影只保存当前可用节点及其历史版本；撤回的节点历史继续由认证文档持有，重新批准后按当前 revision 恢复索引
- 替换及预算淘汰返回旧投影条目；发布新条目后先释放缓存写锁与分片冷读锁，再回收旧投影及完整来源文档
- 新账号订阅授权从一次来源文档读取中同时取得所选节点与 source_revision；现有受管账号按当前路由来源冻结 revision，保持来源验证时序
- 授权操作事务复核发现一处待深入审查的资源路径：`validate_frozen` 持有授权事务时，Admin 随后执行完整来源读取。Store 当前需在同一 PostgreSQL pool 获取连接，低连接容量与并发操作时需确认连接等待上界；待专门验证事务边界后决定是否拆分
- 本轮验证使用一次性私有 harness，正式测试源码保持原样


- PostgreSQL 18.7 自造数据调用实际 `PgSubscriptionStore` 与 `PgManagedEgressState::authorize`，通过热缓存、历史版本、revision 推进、节点撤回拒绝、来源标识匹配、来源缺失、16路并发冷读与物理行替换后密文校验
- PostgreSQL 列权限试验确认运行身份可读取 `revision/xmin/ctid`
- 现有 gateway-admin 集成入口399项通过；分组成员查询修复后专项回归通过
- gateway-store 全量529项在正确隔离凭据下为525项通过、4项失败。失败项为账号出口编辑、代理更新、代理解绑和代理位置清理断言
- 原 `main` 在独立编译目录编译后运行五个候选场景，五项全部复现。分组成员查询场景缺少 `egress_mode` 与 `egress_generation` 字段已在本分支补齐并通过专项回归；其余四项在原 main 与修复分支均出现，断言与当前显式直连及出口代次事实存在差异
- 15字节 Redis 测试口令单项触发16字节最小长度校验；48字节 PostgreSQL／Redis测试凭据下相同 Bundle 用例通过，完整回归中的 Pricing 与 Bundle 场景通过
- Rust 1.99.1 受影响 crates 严格 Clippy、workspace libraries check 与全 workspace 格式曾通过；分组字段补齐后，新一轮 Clippy 组件下载进入等待。该字段已由完整集成测试和分组专项测试编译、执行
- 全 workspace `cargo clippy --all-targets` 的测试目标在 `gateway-plugin-runtime` 现有 `AdminRuntimePorts` fixture 缺少 `engines` 字段处停止；该测试文件保持原样
- PR #25 远端 `changes`、`quality`、`cpr_checks` 通过；项目质量检查未覆盖 CPR Clippy 与 Store 集成回归

## 验证边界

真实上游、生产服务、长期负载与浏览器场景留待相应阶段。正式 Store 测试源码保持原样，PR #25 保留 Draft 供维护者审阅四项基线断言差异。

## 发布与交接

分支 `task/X15-egress-admission` 已推送，审阅入口为 [Draft PR #25](https://github.com/xinchen6666/xinapi/pull/25)，目标 `main`。首批首页、七语、工作台和 Go 取消传递优化另见 [Draft PR #24](https://github.com/xinchen6666/xinapi/pull/24)。

## 本轮优化：准入索引和授权冻结读取

- owner：lead；范围：Store 准入投影、Admin 授权冻结读取与相关架构说明
- 准入索引：仅保存当前可用节点及其历史版本；撤回节点的连接历史继续由认证文档持有
- 锁生命周期：替换和预算淘汰返回旧条目；发布新投影后释放缓存写锁与分片冷读锁，再回收旧投影和完整文档
- 来源读取：新账号订阅授权的一次来源读取同时提供所选节点与 `source_revision`；已有账号继续从当前受管路由核对来源 revision
- 实测结果：同一4,096节点／32,768版本合成来源的估算准入索引由6,045,696字节降到1,511,424字节；缓存替换、预算淘汰及128来源上限检查通过。实际 PostgreSQL `PgSubscriptionStore` harness 的热读、历史版本、撤回／恢复、来源精确匹配、物理行替换认证、缺失来源与16路并发冷读通过
- Admin OpenAI授权既有用例单项通过，gateway-admin 完整集成入口本轮重新执行399项全通过；Rust 1.99.1 gateway-admin／gateway-store生产目标严格 Clippy、Rust workspace格式检查及 `check_ci.py` 通过
- gateway-store完整集成本轮重新执行：529项中525项通过，四项账号出口／代理既有断言再次失败。`account_proxy_edits_preserve_credentials_and_clear_egress_without_audit_secrets`、`managed_proxies_persist_bind_update_all_accounts_and_protect_stale_tests`、`proxy_account_removal_preserves_settings_and_rejects_changed_bindings`、`proxy_location_is_shared_preserved_cleared_and_removed_with_binding` 在原 `main` 的独立对照中已有相同结果；分组成员聚合用例通过
- 远端提交 [3c3c1c5](https://github.com/xinchen6666/xinapi/commit/3c3c1c5049051535d0729f739e9a553252a970fe) 已更新 [Draft PR #25](https://github.com/xinchen6666/xinapi/pull/25)，维持 open/Draft；本轮 `changes`、`quality`、`cpr_checks` 通过，图像及 New API 检查按路径跳过。远端 GitHub commit 由 GitHub API 写入；本地工作分支保留验证用 commit `96453e7`
- 授权事务持有期间读取来源会从同一 pool 获取额外连接，此时序留待独立事务边界验证；本轮保持既有冻结事务合同
