# 应用镜像构建与持续检查

本页覆盖源码到镜像。启动五服务见[运行手册](COMPOSE.md)，早期构建记录见 [X03 工作日志](worklog/X03.md)。

## 日常 CI

[工作流](../.github/workflows/x03.yml)分三种场景：

- **面向 `main` 的 PR** 会检查项目文档链接和变更中的凭据特征，按路径选择 New API 权限回归、CPR Rust 格式、PostgreSQL 回归、前端类型检查与 Compose 配置解析。CPR 作业逐项运行六个 PostgreSQL 用例，覆盖跨提供商分组、四种出口分页、账号切换直连、位置清理、单账号解绑和共享代理变更。每项核对实际运行的名称、数量和结果。
- **推送到 `main`**：构建受影响的应用镜像，执行 New API `--help` 或 CPR `--version`。纯文档变更执行项目检查即可。
- **手动运行**：构建两套应用镜像并执行相同 CLI 检查。镜像在 GitHub 托管 runner 上本地加载，发行与部署另行安排。

检出的应用目录作为镜像构建上下文，各自沿用现有 Dockerfile 与排除规则；CPR 同时纳入同一源码版本的 [轻量登录器](../services/auth-helper/NOTICE)。登录器变更会选择 CPR 镜像检查。依赖和构建工具沿用各自锁定的版本；构建输入与镜像版本检查以正常构建命令及实际 CLI 输出为准。早期导入验证和制品回执工具保留作历史参考，日常工作流使用[项目检查入口](../tools/check_ci.py)。

## 本机构建

先选择所需版本并切到对应源码。本机依次构建应用镜像；按[协作入口](../AGENTS.md#服务器资源与源码保留)预留磁盘和内存，完整双镜像优先走 GitHub Actions。命令在仓库根目录执行，标签可换成部署时约定的值。

```bash
docker buildx build --load --platform linux/amd64 \
  -f deploy/docker/new-api.Dockerfile -t xinapi/new-api:x04-local services/new-api
```

CPR 使用 `runtime` 目标，按所选已提交源码的 `release/version.yaml` 填入 `CPR_VERSION`。配方和两个源码目录从同一 `HEAD` 准备至临时上下文，登录器随后安装到 CPR 容器内的独立 Python 环境：

```bash
version=3.54.2
recipe_dir=$(mktemp -d)
context_dir="$recipe_dir/context"
mkdir -p "$context_dir/auth-helper"
git archive --format=tar HEAD:services/codex-proxy-rs | tar -x -C "$context_dir"
git archive --format=tar HEAD:services/auth-helper | tar -x -C "$context_dir/auth-helper"
git show HEAD:deploy/docker/cpr.Dockerfile > "$recipe_dir/Dockerfile"
git show HEAD:services/codex-proxy-rs/deploy/Dockerfile.dockerignore > "$recipe_dir/Dockerfile.dockerignore"
docker buildx build --load --platform linux/amd64 --target runtime \
  --build-arg "CPR_VERSION=$version" \
  -f "$recipe_dir/Dockerfile" -t xinapi/cpr:x04-local "$context_dir"
docker run --rm --network none --read-only xinapi/cpr:x04-local --version
```

完成后清理本次创建的临时配方目录。版本值随所选源码更新，传给 Compose 的标签和实际构建标签保持一致。

CI 覆盖源码检查、指定的 PostgreSQL 行为回归、镜像构建和 CLI 验证。界面、OAuth、模型流和实际出口按业务场景另行验证。当前构建平台为 Linux amd64。
