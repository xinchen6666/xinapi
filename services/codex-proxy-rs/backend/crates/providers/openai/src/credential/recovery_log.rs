//! OAuth 成功操作的安全结果记录
//!
//! 凭据仅随准备对象交给 Store；日志仅保留操作、账号引用和令牌存在标记
//! Host 沿用独立日志的滚动、清理和队列策略

const OAUTH_RECOVERY_LOG_TARGET: &str = "oauth_recovery";
const OAUTH_RECOVERY_PROVIDER: &str = "openai";

/// 产生可恢复 token 组的 OAuth 操作
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CodexOAuthRecoveryOperation {
    /// 直接提供 AT/RT 的导入
    ImportDirect,
    /// 仅提供 RT 的导入，先交换得到 AT
    ImportRefreshToken,
    /// 管理员手动触发的 RT 交换
    ManualRefresh,
    /// 调度器触发的 RT 交换
    ScheduledRefresh,
    /// 授权码加 PKCE 的 token 交换
    AuthorizationCode,
}

impl CodexOAuthRecoveryOperation {
    const fn as_str(self) -> &'static str {
        match self {
            Self::ImportDirect => "import_direct",
            Self::ImportRefreshToken => "import_refresh_token",
            Self::ManualRefresh => "manual_refresh",
            Self::ScheduledRefresh => "scheduled_refresh",
            Self::AuthorizationCode => "authorization_code",
        }
    }
}

/// 发出安全的 OAuth 成功事件，敏感材料交给 Store 原子提交
///
/// 此处仅记录结果与令牌存在标记；Host 负责独立日志的生命周期
pub(crate) fn record_oauth_recovery(
    operation: CodexOAuthRecoveryOperation,
    account_id: Option<&str>,
    access_token: &str,
    refresh_token: Option<&str>,
) {
    tracing::info!(
        target: OAUTH_RECOVERY_LOG_TARGET,
        event = "oauth_recovery",
        provider = OAUTH_RECOVERY_PROVIDER,
        operation = operation.as_str(),
        account_id = account_id.unwrap_or_default(),
        result = "token_received",
        has_access_token = !access_token.is_empty(),
        has_refresh_token = refresh_token.is_some(),
        "OAuth operation result"
    );
}
