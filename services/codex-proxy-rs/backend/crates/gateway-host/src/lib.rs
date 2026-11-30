//! 网关进程与操作系统能力：配置发现、日志、任务、自更新与 serve/drain

mod account_login;
pub use account_login::PythonAccountLoginExecutor;

pub mod client_distribution;
mod command_line;
pub mod config;
mod engine;
mod logging;
pub mod official_plugins;
pub mod outbound;
pub mod peer;
pub mod plugin_distribution;
pub mod pricing;
pub mod process;
pub mod proxy_probe;
pub mod retention;
pub mod serve;
pub mod subscription_fetch;
pub mod system_update;
pub mod workers;

use std::sync::Arc;

use axum::Router;
use gateway_admin::ports::{
    client_distribution::ClientDistributionResolver, plugin_release::OfficialPluginReleaseFiles,
    system::SystemOperations,
};
use gateway_core::health::{HealthProbe, WorkerHealthSource};
use gateway_core::lifecycle::CancellationToken;
use gateway_core::lifecycle::ConnectionLifecycle;
use gateway_core::task::{WorkerContribution, WorkerLeaderLeasePort};

pub use config::{HostConfig, LoadableConfig, load_config};

/// Host 配置加载与各能力配置校验共用的脱敏错误
#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("配置文件 {path} 的字段 {field:?} 不合法")]
    InvalidValue {
        path: std::path::PathBuf,
        field: String,
    },
    #[error("current directory is unavailable")]
    CurrentDirectory,
    #[error("deploy/config.yaml was not found")]
    ConfigFileNotFound,
    #[error("configuration path is invalid")]
    InvalidConfigPath,
    #[error("configuration document is invalid: {path}")]
    InvalidDocument { path: std::path::PathBuf },
    #[error("配置文件 {path} 缺少必填字段 {field:?}")]
    MissingField {
        path: std::path::PathBuf,
        field: String,
    },
    #[error("configuration field is invalid: {0}")]
    InvalidField(&'static str),
    #[error("environment variable is invalid: {0}")]
    InvalidEnvironment(&'static str),
}

use self::client_distribution::RgAdguardClientDistribution;
use self::logging::{LogGuard, initialize_logging};
use self::serve::{ConnectionTracker, serve_router};
use self::subscription_fetch::HttpSubscriptionSource;
use self::system_update::ProcessSystemOperations;
use self::workers::WorkerSupervisor;

/// Host 初始化的能力集；字段全部私有，不暴露内部监督器或进程状态
pub struct HostBundle {
    config: HostConfig,
    log_guard: LogGuard,
    cancellation: CancellationToken,
    connections: Arc<ConnectionTracker>,
    workers: WorkerSupervisor,
    system: Arc<ProcessSystemOperations>,
    client_distribution: Arc<RgAdguardClientDistribution>,
    subscription_source: Arc<HttpSubscriptionSource>,
    official_plugins: Arc<official_plugins::FileOfficialPluginRelease>,
    command_signal: Option<command_line::SignalGuard>,
    engines: Arc<engine::EngineSupervisor>,
}

/// 在启动其他包之前初始化进程级能力
pub async fn initialize(config: HostConfig) -> Result<HostBundle, HostError> {
    let official_plugins = Arc::new(official_plugins::FileOfficialPluginRelease::new(
        config
            .system_update
            .official_plugins_dir()
            .map_err(|_| HostError::OfficialPluginRelease)?,
    ));
    let log_guard = initialize_logging(&config.logging, config.timezone)?;
    let cancellation = CancellationToken::new();
    let connections = Arc::new(ConnectionTracker::new(cancellation.clone()));
    // 关闭请求先排空 HTTP/WS，写泵仍需接收在途请求的最后写入
    // Worker 使用独立信号，只由 drain 结束后的 shutdown 或析构触发
    let workers = WorkerSupervisor::new(CancellationToken::new());
    let system = Arc::new(ProcessSystemOperations::new(
        cancellation.clone(),
        config.system_update.clone(),
    ));
    let client_distribution = Arc::new(RgAdguardClientDistribution::new());
    let subscription_source = Arc::new(
        subscription_fetch::HttpSubscriptionSource::new()
            .map_err(|_| HostError::SubscriptionSource)?,
    );
    let engines = Arc::new(engine::EngineSupervisor::new(
        &config.runtime_data_dir,
        cancellation.child_token(),
    ));
    Ok(HostBundle {
        config,
        log_guard,
        cancellation,
        connections,
        workers,
        system,
        client_distribution,
        subscription_source,
        official_plugins,
        command_signal: None,
        engines,
    })
}

/// CLI 的 stdout/stderr 属于命令结果；宿主诊断只保留已配置的文件日志
pub async fn initialize_command_line(mut config: HostConfig) -> Result<HostBundle, HostError> {
    config.logging.stdout = false;
    let mut host = initialize(config).await?;
    host.command_signal = Some(command_line::SignalGuard::start(host.cancellation()));
    Ok(host)
}

impl HostBundle {
    /// 向启动控制台报告一个组装阶段已就绪
    pub fn report_startup_ready(&self, service: &'static str) {
        tracing::info!(target: "gateway_startup", service, "服务启动正常");
    }

    #[must_use]
    pub fn cancellation(&self) -> CancellationToken {
        self.cancellation.clone()
    }

    /// 受管引擎监督入口；进程随 Bundle 释放而回收
    #[must_use]
    pub fn engines(&self) -> Arc<dyn gateway_admin::ports::engine::EngineHost> {
        self.engines.clone()
    }

    /// 组合根安装的托管发送准入，每次请求核对Store与实际引擎
    pub fn install_managed_egress(
        &self,
        state: Arc<dyn gateway_core::account::ManagedEgressState>,
    ) -> Result<(), HostError> {
        let gate = Arc::new(engine::admission::StrictEgressGate {
            state,
            engines: self.engines.clone(),
        });
        gateway_egress::install_managed_gate(gate).map_err(|_| HostError::ManagedEgress)
    }

    #[must_use]
    pub fn system_operations(&self) -> Arc<dyn SystemOperations> {
        self.system.clone()
    }

    #[must_use]
    /// 返回惰性下载解析能力；网络请求只会在管理 API 调用时发生
    pub fn client_distribution_resolver(&self) -> Arc<dyn ClientDistributionResolver> {
        self.client_distribution.clone()
    }

    /// 返回与当前可执行文件一同部署的只读官方插件发行目录
    #[must_use]
    pub fn official_plugin_release_files(&self) -> Arc<dyn OfficialPluginReleaseFiles> {
        self.official_plugins.clone()
    }

    /// 身份来自构建脚本写入二进制的常量，不采信运行时配置或环境覆盖
    #[must_use]
    pub fn official_plugin_release_identity(
        &self,
    ) -> gateway_admin::model::plugins::official::OfficialPluginReleaseIdentity {
        gateway_admin::model::plugins::official::OfficialPluginReleaseIdentity {
            gateway_version: env!("CPR_VERSION").to_owned(),
            gateway_git_sha: env!("CPR_GIT_SHA").to_owned(),
        }
    }

    #[must_use]
    pub fn proxy_probe<E>(
        &self,
        build_client: impl Fn(reqwest::ClientBuilder) -> Result<reqwest::Client, E>
        + Send
        + Sync
        + 'static,
    ) -> Arc<dyn gateway_admin::ports::proxy::ProxyProbe> {
        let probe = std::env::var("CPR_PROXY_PROBE_URL")
            .map(proxy_probe::HttpProxyProbe::new)
            .unwrap_or_default();
        Arc::new(probe.with_client_builder(build_client))
    }

    /// 订阅预览使用的受控下载能力；网络请求只在管理 API 调用时发生
    #[must_use]
    pub fn subscription_source(
        &self,
    ) -> Arc<dyn gateway_admin::ports::subscription::SubscriptionDocumentSource> {
        self.subscription_source.clone()
    }

    #[must_use]
    pub fn connection_lifecycle(&self) -> Arc<dyn ConnectionLifecycle> {
        self.connections.clone()
    }

    /// 报告文件日志写入或归档失败，避免将缺失日志误报为完整
    #[must_use]
    pub fn logging_health_probe(&self) -> Arc<dyn HealthProbe> {
        self.log_guard.health_probe()
    }

    #[must_use]
    pub fn worker_health(&self) -> Arc<dyn WorkerHealthSource> {
        self.workers.health_source()
    }

    pub fn start_workers(
        &self,
        plan: Vec<WorkerContribution>,
        lease: Arc<dyn WorkerLeaderLeasePort>,
        diagnostics: Arc<dyn gateway_core::diagnostics::OperationalDiagnostics>,
    ) -> Result<(), HostError> {
        self.system.set_diagnostics(Arc::clone(&diagnostics));
        self.workers.start(plan, lease, diagnostics)?;
        Ok(())
    }

    /// 进程唯一阻塞点；停止 HTTP 监听后完成 worker join
    pub async fn serve(self, router: Router) -> Result<(), HostError> {
        let result = serve_router(
            router,
            &self.config.listen.host,
            self.config.listen.port,
            self.cancellation.clone(),
            Arc::clone(&self.connections),
        )
        .await;
        self.cancellation.cancel();
        self.engines.shutdown().await;
        self.workers
            .shutdown(self.config.worker_shutdown_timeout())
            .await;
        match &result {
            Ok(()) => {
                tracing::info!(target: "gateway_shutdown", pid = std::process::id(), "HTTP 监听已关闭，后台任务已结束")
            }
            Err(error) => {
                tracing::error!(target: "gateway_shutdown", pid = std::process::id(), %error, "HTTP 服务异常停止，后台任务已清理")
            }
        }
        result?;
        Ok(())
    }
}

impl Drop for HostBundle {
    fn drop(&mut self) {
        // CLI、启动失败和 serve future 被丢弃也要通知公共能力停止
        // WorkerSupervisor 自己负责取消并终止剩余任务
        self.cancellation.cancel();
    }
}

#[derive(Debug, thiserror::Error)]
pub enum HostError {
    #[error("托管出口准入安装失败")]
    ManagedEgress,
    #[error(transparent)]
    Logging(#[from] logging::LogError),
    #[error(transparent)]
    Workers(#[from] workers::WorkerStartError),
    #[error(transparent)]
    Serve(#[from] serve::ServeError),
    #[error("官方插件发行目录不可用")]
    OfficialPluginRelease,
    #[error("订阅下载客户端初始化失败")]
    SubscriptionSource,
}
