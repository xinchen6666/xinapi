# X11 统一账号授权中心与弹性出口

- 状态：done（源码与必要运行验证已交付任务分支，PR／合入／部署分别记录）
- 开工：2026-11-29 UTC
- 负责人：主控 lead 集成、运行验证与全局文档；web-integrate 完成前端收拢，bff-integrate 接续真实会话／下载验证
- 分支：task/X11-auth-center，基于已有 X11 账号接入源码创建独立工作树，原工作区首页与语言编辑保留
- 依赖：既有 X09 出口代次、X10 发送准入、X11 官方登录与 Token 导入、X12 管理工作台

## 用户确认的结果

管理员通过左侧独立「账号授权中心」完成官方 OAuth、邮箱密码与 TOTP 自动登录、AT／RT／JSON 导入，并显式选择服务器直连、订阅节点或自定义代理。原授权页签迁移至独立路由，账号列表重新授权携带原账号目标，保存后可修改出口。

CPR 使用 AES-256-GCM 持久托管登录凭据，RT 明确失效后按账号当前出口续登。账号可导出 AT、RT、Token JSON、sub2api JSON、Codex JSON 和 CPA ZIP，目标客户端格式依据实际 OAuth 客户端与字段资格生成。

## 实现与协作

CPR 管理与存储持有账号、出口代次、加密材料和审计事实；Provider 持有上游协议、签名验证和续登；Go BFF 检查管理员、浏览器来源与会话归属；React 复用项目已有业务组件。Python 登录核心参考 [chatgpt2api-dsh](https://github.com/yang0/chatgpt2api-dsh)，授权与导出结构参考 [sub2api](https://github.com/Wei-Shaw/sub2api)，采用部分保留 MIT 来源与许可。

指定会话 session-9d4522d3-671b-4a96-af13-7d33739b449a 经公开会话接口接收任务并实现首批 CPR／Go／Web 接线。随后 freegg 路由出现 HTTP401 AUTH，主控已展示原始错误；用户选择「主控先接续实施」。原模型配置保持，当前主控接管其源码及集成。正式测试源码保持原状，新增运行检查均置于私有临时目录。

登录器与 Host 通过逐步准入管道，在每个认证请求前核对冻结账号／operation 的当前发送资格；父进程拥有取消、总时限、输出预算和子进程回收。上游身份替换而本次缺少新登录秘密时，凭据事务同步清理旧身份的托管材料。显式直连跳过环境代理，订阅节点继续沿批准版本与实际引擎准入，自定义代理保存真实选择。

构建目标显式纳入同一源码版本的登录器；正式镜像工具与 CI 准备对应上下文，登录器变更触发 CPR 检查。镜像将登录依赖安装到独立 Python 环境。安装说明覆盖新入口、接入方式、出口、导出和持久密钥。

## 已完成验证

[脱敏结果](../evidence/X11-auth-center-modules.json)区分模块、实际产品进程、自造上游和剩余范围。

- Go 1.26.10：导出生产格式器47项；已有会话／来源与权限回归、相关控制器／路由／服务／DTO包构建通过；完整 New API 程序构建通过
- Python 3.12.3／curl_cffi0.17.0：真实受控HTTPS／CONNECT检查64项；普通stdio输入5项、严格逐步许可／拒绝管道3项、代理URL合同7项通过
- 构建工具：同版本源码上下文与检查选择13项通过，ruff格式／静态检查、JSON／YAML／Shell语法通过
- Rust1.99.1：全工作区离线 `cargo check`、全工作区格式检查、最终CPR程序构建及 `--help` 通过；已有Admin凭据31项与Provider凭据304项合计335项通过
- Bun1.4.4：1,557文件／2项目类型检查通过，32个TS／TSX限定lint零错误／警告，39文件定向格式完成；7个已有测试文件52项通过，Rsbuild2.2.0生产构建通过，210字面量翻译键七语全覆盖
- Chromium141／Playwright1.56.1：生产前端配自造API完成11项操作，覆盖独立导航、挑战提示和秘密清空、导入、两种代理选择及创建、旧页迁移、Blob下载、原目标重授权、换出口、窄屏及秘密存储排除，页面异常／意外API路径均为零。[桌面](../evidence/X11-auth-center-mock.png)与[窄屏](../evidence/X11-auth-center-mobile-mock.png)均为自造身份；临时浏览器／静态服务已停止
- PostgreSQL18：全新50条SQL迁移与49条旧迁移后0050升级通过，存量资料／继承出口保留、受管模式回填及秘密账号删除级联通过；随后真实CPR SQLx启动与重复迁移通过
- 实际自动登录：产品CPR、Python子进程、PostgreSQL／Redis，经自造TLS认证与选定代理完成TOTP、固定JWKS RS256／issuer／audience／nonce、真实额度请求验证，提交账号和AES密文；密文检查排除登录／TOTP明文，详情仅投影存在事实
- 实际自动续登：上游返回明确 `refresh_token_expired` 后，从AES密文读取登录材料并重新认证，接口200、账号正常。错密钥启动拒绝、原密钥重启、跨账号密文拒绝及恢复后重启4项通过
- 实际出口：自定义代理／直连切换递增代次；Mihomo1.19.33从真实批准来源启动节点并完成自动登录与账号提交，持久proxy／node／generation对应；撤销原节点后刷新503且上游发送增量零，恢复批准后直连切回订阅成功、代次3
- 实际发送中撤销：授权响应暂停时停用订阅账号，后续密码与Token请求增量零，返回503；恢复启用后账号保留
- 实际换身份：原账号通过Token／JSON重新授权至另一上游身份成功，同一提交清理旧AES登录材料
- 真实BFF：New API／SQLite浏览器会话连接产品CPR／PostgreSQL，下载22项、会话／来源／审计15项、写入10项通过。覆盖六格式200／attachment／no-store／nosniff与内容、同管理员跨会话归属拒绝、撤销会话拒绝、取消回放终态、匿名／跨源拒绝、审计仅账号ID／格式／结果、真实自动登录／AT／RT／JSON导入、原账号重授权与保存后换出口

## 失败与修正范围

Go格式器首轮自造响应账号数量与选择错配，修正运行数据后通过。Python依赖下载首轮超时，改用HTTPS镜像安装成功；临时curl适配改为支持的RESOLVE方式。Rust固定Git缓存缺失与组件下载等待通过显式工具链和依赖获取解决，锁文件仅登记两项新增直接依赖。

Rust首轮产品编译定位 `ExposeSecret` 名称导入，修正后通过。Provider首轮302项通过／2项失败，定位opaque导入额外收紧与Codex generic invalid_grant分类偏差，恢复原有兼容语义后335项全过。首轮Admin architecture过滤命中零用例，按零执行记录，随后执行credentials范围。

前端首轮nullable保护错误已修正；既有pricing fixture因只挂Web目录而缺失，改挂完整New API后类型通过；格式化显露的多行花括号由限定lint修复。浏览器初期缺工具、fixture全局响应和选择器问题均在私有运行工具修正。

隔离SQL环境补齐最小sqlx历史表后验证通过；真实SQLx运行另行通过。认证fixture改为独立CA／叶证书后Rust TLS通过；临时代理补齐HTTP请求体与CONNECT目标端口后实际续登／订阅通过；重启检查改用真实监听及启动日志。

## 当前接续

真实BFF浏览器5项操作通过：页面登录、独立授权中心、当前会话回执、实际凭据下载及窄屏访问，页面异常零。[桌面](../evidence/X11-auth-center-bff.png)和[窄屏](../evidence/X11-auth-center-bff-mobile.png)截图在加载完成后保存。

实现提交 [d8bb87b](https://github.com/xinchen6666/xinapi/commit/d8bb87b73b56a1ad310bbcef619e935ae541807f)已推送[任务分支](https://github.com/xinchen6666/xinapi/tree/task/X11-auth-center)，GitHub读取已确认。首次远端主干fetch低速超时，任务分支push成功。初次本地提交缺作者配置，采用单次Codex代理署名完成提交，仓库配置保持。

最终独立只读复核在已读范围内暂无新增严重必须修复项。正式测试源码、原工作区首页与语言编辑保持。所有本轮CPR／Mihomo、BFF／转发、认证fixture、临时PostgreSQL／Redis均已停止，原有Agent2API与Magpie继续运行。私有配置和验证材料保留在运行目录，公开提交仅产品源码与脱敏证据。

## 主干适配与审阅

- 2026-11-30，lead 在独立工作树建立 `task/X11-auth-center-main`。起点为已部署的 `task/X11-account-access`，完整包含当前 `main` 及 ECH、双入口接入、七语和部署记录五笔提交
- 将授权中心实现和交付记录两笔提交按原顺序移植，全部直接应用。与已验证的授权中心分支相比，产品源码、依赖、迁移及构建配置均保持，原首页工作区保留
- 集成分支复验：项目文档与凭据检查、15 项既有工具回归、Rustfmt、11 个 Go 文件格式、1,557 个前端文件类型检查、34 个前端文件 lint、52 项前端已有回归及 64 项隔离 HTTPS／CONNECT 登录检查通过。完整构建、实际 BFF 和页面交互沿用前轮对应源码的运行证据
- [集成分支](https://github.com/xinchen6666/xinapi/tree/task/X11-auth-center-main)已通过[PR #22](https://github.com/xinchen6666/xinapi/pull/22)普通合入主干。镜像及生产结果见下节；真实第三方账号与目标客户端继续按实际操作记录

## 双镜像与生产切换

- 用户确认本轮普通合入和生产切换；[合并提交](https://github.com/xinchen6666/xinapi/commit/c13c7454c69573f7299d63f24f30974488db643c)与[主干双镜像检查](https://github.com/xinchen6666/xinapi/actions/runs/46684045391)均已读回，检查成功。部署使用对应审阅版本的 `x11-auth-center-candidate-linux-amd64` 双镜像；[候选打包](https://github.com/xinchen6666/xinapi/actions/runs/46388433484)独立完成
- 2026-12-02 00:32（Asia/Shanghai）完成切换核对。目标机导入两份候选归档，CLI实际返回New API帮助和CPR3.54.2；只修改原私有部署文件的两项应用镜像选择，原项目、全部持久卷、私有模板、Mihomo及小内存限制保持
- CPR实际执行0049到0050，失败记录零，原卷创建32字节／0600／UID10001登录密钥。管理员1、账号组1、订阅来源1、历史操作终态保留；当前上游账号、路由和渠道均为零，切换时恢复清单为空
- 原PostgreSQL／Redis进程继续，其他容器及Caddy进程保持，应用重启次数零。核对时可用内存约794MiB、磁盘约17.1GiB；此为即时观测，持续负载继续按业务验证
- 实际HTTPS浏览器8项通过：管理员登录、安全Cookie、新授权入口与三种接入按钮、加密托管说明表单、既有来源读取、窄屏及页面异常零。[桌面](../evidence/X11-auth-center-production.png)与[窄屏](../evidence/X11-auth-center-production-mobile.png)仅显示公共菜单与当前空态；完整脱敏结果见[生产证据](../evidence/X11-auth-center-production.json)
- 首次切换后元数据断言发现一处既有只读启动脚本路径在重建时生效；读取原Compose解析结果后确认该路径为已有配置，持久卷／认证／资源保持。首轮浏览器等待超时与邮箱标签大小写差异经私有验证脚本修正，最终8项通过；产品源码保持

## 接手动作

管理员从左侧「账号授权中心」完成私有上游授权，再读取实际可用模型、配置专用渠道ID、授予成员账号组并完成首个生产请求。本轮实际上游凭据提交与模型调用为 `not_run`，Codex／CPA客户端实机消费和持续容量留待实际使用。生产重建后若已有受管账号，按当前路由的原已发布操作恢复出口后再继续成员请求。
