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

## 回归诊断与验证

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
