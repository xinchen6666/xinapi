//! 账号续登秘密、执行结果与受控登录端口

use std::fmt;

use futures::future::BoxFuture;
use secrecy::SecretString;

use super::{OutboundProxy, ProviderAccountId};

/// 续登输入只在请求、受控执行器与加密仓储之间传递
#[derive(Clone)]
pub struct AccountLoginCredentials {
    pub email: String,
    pub login_secret: SecretString,
    pub totp_secret: Option<SecretString>,
}

impl fmt::Debug for AccountLoginCredentials {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("AccountLoginCredentials(<redacted>)")
    }
}

/// 执行器返回真实交换材料，身份解释与验签仍由 Provider 完成
#[derive(Clone)]
pub struct AccountLoginTokens {
    pub access_token: SecretString,
    pub refresh_token: Option<SecretString>,
    pub id_token: Option<SecretString>,
    pub expires_in: Option<u64>,
    pub oauth_client_id: String,
    pub oauth_scope: Option<String>,
    pub token_endpoint: String,
    pub id_token_nonce: Option<SecretString>,
}

impl fmt::Debug for AccountLoginTokens {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("AccountLoginTokens(<redacted>)")
    }
}

/// 固定分类区分管理员处理、刷新失效与网络失败
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum AccountLoginError {
    #[error("manual_verification_required")]
    ManualVerificationRequired,
    #[error("credentials_rejected")]
    CredentialsRejected,
    #[error("refresh_token_rejected")]
    RefreshTokenRejected,
    #[error("upstream_network_error")]
    Network,
    #[error("upstream_rate_limited")]
    RateLimited,
    #[error("token_response_invalid")]
    InvalidToken,
    #[error("login_unavailable")]
    Unavailable,
}

/// Host 持有进程、时间和输出预算，Provider 持有上游令牌验证
pub trait AccountLoginExecutor: Send + Sync {
    fn login<'a>(
        &'a self,
        credentials: &'a AccountLoginCredentials,
        proxy: Option<&'a OutboundProxy>,
    ) -> BoxFuture<'a, Result<AccountLoginTokens, AccountLoginError>>;

    /// 续登显式沿用已存客户端，旧执行器保持能力缺省
    fn login_for_client<'a>(
        &'a self,
        _credentials: &'a AccountLoginCredentials,
        _oauth_client_id: &'a str,
        _proxy: Option<&'a OutboundProxy>,
    ) -> BoxFuture<'a, Result<AccountLoginTokens, AccountLoginError>> {
        Box::pin(async { Err(AccountLoginError::Unavailable) })
    }

    fn refresh<'a>(
        &'a self,
        refresh_token: &'a SecretString,
        oauth_client_id: &'a str,
        proxy: Option<&'a OutboundProxy>,
    ) -> BoxFuture<'a, Result<AccountLoginTokens, AccountLoginError>>;
}

/// Provider 后台续登按当前账号读取秘密，普通视图只读取配置存在事实
pub trait LoginCredentialStore: Send + Sync {
    fn load<'a>(
        &'a self,
        account_id: &'a ProviderAccountId,
    ) -> BoxFuture<'a, Result<Option<AccountLoginCredentials>, AccountLoginError>>;
}
