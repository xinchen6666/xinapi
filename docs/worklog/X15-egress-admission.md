# X15 受管出口来源准入读取优化

- 负责人：lead；分支：task/X15-egress-admission
- 前置：当前 main 的受管出口与授权中心；首批前端／Go 优化见独立 Draft PR #24
- 范围：来源存储窄查询合同、PostgreSQL 来源准入投影、受管发送调用、架构说明与本日志
- 目标：逐次读取来源行身份；稳定行复用只含准入事实的投影；行身份更新时认证完整文档并重建投影
- 容量：投影估算上限64 MiB，来源数上限128；16个分片锁合并同分片冷读
- 数据边界：来源文档、连接参数与历史继续由现有认证密文持有；数据库 schema 和迁移集沿既有合同

## 实施

- `SubscriptionStore` 增加单节点版本准入查询；`PgManagedEgressState` 发送前逐次调用
- PostgreSQL Store 用 `revision/xmin/ctid` 识别当前来源行；缓存投影只含来源ID、节点ID、节点可用状态及历史版本归属
- 缓存身份匹配时进行只读命中；revision 或物理行替换后读取密文、沿原 AEAD 与元数据规则验证并重建投影
- 分组成员投影的 PostgreSQL 查询补充 `egress_mode` 与 `egress_generation`，保持 Admin 映射拥有现行出口事实

## 实际验证

- Rust 1.99.1：受影响 crate 严格 Clippy、backend workspace library check、相关 Rustfmt 与全 workspace 格式检查通过
- PostgreSQL 18.7 自造记录：实际调用 `PgSubscriptionStore` 与 `PgManagedEgressState::authorize`，验证缓存命中、历史版本、revision 更新、节点撤回后拒绝、规范来源 ID、来源缺失、16路并发冷读、同 revision 物理行替换后重新校验；全部通过
- PostgreSQL 列权限核对显示 `revision/xmin/ctid` 准入查询可执行
- Admin 现有集成入口399项通过；分组成员回归在补齐出口字段后通过
- Store 全量回归在合规48字节测试凭据下完成：529项中525项通过，4项失败。四项为直连表示与出口代次的旧断言差异
- 在独立目录强制编译原 `main` 后，五个候选回归场景均失败。原分组成员查询投影缺少 `egress_mode` 与 `egress_generation`；修复分支补齐字段后该场景通过。其余四项在原 `main` 与修复分支同样出现
- 15字节 Redis 测试口令复现 Store 配置长度拒绝；合规48字节数据库及 Redis 凭据下，同一 Bundle 凭据回归通过
- 全 workspace `cargo clippy --all-targets` 到 `gateway-plugin-runtime` 测试辅助初始化 `AdminRuntimePorts` 时缺少 `engines` 字段。受影响 crate Clippy 与 workspace libraries check 通过，测试文件保持原样
- GitHub PR 工作流 `changes`、`quality`、`cpr_checks` 通过；CPR 检查覆盖 Python 语法与 Rust 格式，镜像和 New API 检查按变更范围跳过

## 验证边界

真实上游、生产服务、长期负载与浏览器场景留待相应阶段。PR #25 保持 Draft，包含准入投影和分组查询修复；无 Store 测试源码调整。

## 发布与交接

当前分支 `task/X15-egress-admission` 已推送到 `xinchen6666/xinapi`，审阅入口为 [Draft PR #25](https://github.com/xinchen6666/xinapi/pull/25)，目标 `main`。首批首页、七语、工作台和 Go 取消传递优化另见 [Draft PR #24](https://github.com/xinchen6666/xinapi/pull/24)。独立源码工作树保留供维护者审阅。
