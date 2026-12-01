//! 受控登录结果验证与每账号刷新后的续登恢复

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use gateway_admin::model::provider_credentials::ProviderDocument;
use gateway_admin::ports::provider::{ProviderAdminError, ProviderAdminErrorKind};
use gateway_core::account::{
    AccountLoginCredentials, AccountLoginError, AccountLoginExecutor, AccountLoginTokens,
    LoginCredentialStore, NewProviderAccount, OpaqueProviderData, OutboundProxy, ProviderAccount,
};
use secrecy::{ExposeSecret, SecretString};

use super::admin::{CodexCredentialAdmin, UnresolvedCodexOAuthCredential};
use super::codec::CodexCredentialCodec;
use super::oidc::verify_id_token;
use super::quota::{CodexCredentialQuotaError, CodexCredentialQuotaService};
use super::token_client::{
    AccountTokenRefresh, OFFICIAL_CODEX_OAUTH_CLIENT_ID, OFFICIAL_CODEX_TOKEN_ENDPOINT,
    OFFICIAL_PLATFORM_OAUTH_CLIENT_ID, OFFICIAL_PLATFORM_TOKEN_ENDPOINT, RefreshFailure, TokenPair,
    TokenRefresher,
};
use super::types::{CodexOAuthSecret, parse_access_token_expiration, parse_chatgpt_jwt_claims};

const MAX_TOKEN_BYTES: usize = 64 * 1024;
/// 刷新、续登与资源验证共用预算，为既有 300s lease 内的 CAS 提交保留时间
const ACCOUNT_REFRESH_TIMEOUT: Duration = Duration::from_secs(240);

fn token_context_is_valid(tokens: &AccountLoginTokens) -> bool {
    let endpoint = match tokens.oauth_client_id.as_str() {
        OFFICIAL_CODEX_OAUTH_CLIENT_ID => OFFICIAL_CODEX_TOKEN_ENDPOINT,
        OFFICIAL_PLATFORM_OAUTH_CLIENT_ID => OFFICIAL_PLATFORM_TOKEN_ENDPOINT,
        _ => return false,
    };
    tokens.token_endpoint == endpoint
        && valid_token(tokens.access_token.expose_secret())
        && tokens
            .refresh_token
            .as_ref()
            .is_none_or(|token| valid_token(token.expose_secret()))
        && tokens
            .id_token
            .as_ref()
            .is_none_or(|token| valid_token(token.expose_secret()))
        && tokens.oauth_scope.as_deref().is_none_or(|value| {
            !value.is_empty() && value.len() <= 2048 && !value.chars().any(char::is_control)
        })
}

/// OIDC 身份与请求 email、访问令牌主体一起绑定；资源资格随后由真实 quota 请求确认
pub(crate) async fn validate_login_tokens(
    tokens: &AccountLoginTokens,
    credentials: &AccountLoginCredentials,
    proxy: Option<&OutboundProxy>,
) -> Result<(), AccountLoginError> {
    if !token_context_is_valid(tokens)
        || credentials.email.trim().is_empty()
        || credentials.email.len() > 512
        || credentials
            .email
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
        || credentials.login_secret.expose_secret().is_empty()
    {
        return Err(AccountLoginError::InvalidToken);
    }
    let id_token = tokens
        .id_token
        .as_ref()
        .ok_or(AccountLoginError::InvalidToken)?;
    let nonce = tokens
        .id_token_nonce
        .as_ref()
        .ok_or(AccountLoginError::InvalidToken)?;
    let identity = verify_id_token(id_token, &tokens.oauth_client_id, Some(nonce), proxy).await?;
    if identity
        .email
        .as_deref()
        .is_some_and(|email| !email.eq_ignore_ascii_case(credentials.email.trim()))
    {
        return Err(AccountLoginError::InvalidToken);
    }
    let claims = access_token_claims(tokens.access_token.expose_secret())?;
    if claims.get("sub").and_then(serde_json::Value::as_str) != Some(identity.subject.as_str()) {
        return Err(AccountLoginError::InvalidToken);
    }
    Ok(())
}

pub(crate) fn login_token_document(tokens: AccountLoginTokens) -> ProviderDocument {
    let document = serde_json::json!({
        "access_token": tokens.access_token.expose_secret(),
        "refresh_token": tokens.refresh_token.as_ref().map(ExposeSecret::expose_secret),
        "id_token": tokens.id_token.as_ref().map(ExposeSecret::expose_secret),
        "oauth_client_id": tokens.oauth_client_id,
        "oauth_scope": tokens.oauth_scope,
    });
    ProviderDocument::new(OpaqueProviderData::new(
        document.as_object().cloned().unwrap_or_default(),
    ))
}

/// 原有 Codex refresher 保留；Platform 仅使用受控执行器与实际已保存的 client
pub(crate) struct LoginTokenRefresher {
    inner: Arc<dyn TokenRefresher>,
    executor: Arc<dyn AccountLoginExecutor>,
    login_secrets: Option<Arc<dyn LoginCredentialStore>>,
    quota: Arc<CodexCredentialQuotaService>,
}

impl LoginTokenRefresher {
    pub(crate) fn new(
        inner: Arc<dyn TokenRefresher>,
        executor: Arc<dyn AccountLoginExecutor>,
        login_secrets: Option<Arc<dyn LoginCredentialStore>>,
        quota: Arc<CodexCredentialQuotaService>,
    ) -> Self {
        Self {
            inner,
            executor,
            login_secrets,
            quota,
        }
    }

    async fn relogin(
        &self,
        account: &ProviderAccount,
        credentials: &AccountLoginCredentials,
        oauth_client_id: &str,
    ) -> Result<AccountTokenRefresh, RefreshFailure> {
        gateway_egress::admit_account(account.id().as_str(), account.outbound_proxy())
            .await
            .map_err(|_| refresh_login_error(AccountLoginError::Network))?;
        let tokens = self
            .executor
            .login_for_client(credentials, oauth_client_id, account.outbound_proxy())
            .await
            .map_err(relogin_error)?;
        if tokens.oauth_client_id != oauth_client_id {
            return Err(refresh_login_error(AccountLoginError::InvalidToken));
        }
        validate_login_tokens(&tokens, credentials, account.outbound_proxy())
            .await
            .map_err(refresh_login_error)?;
        let metadata = parse_chatgpt_jwt_claims(tokens.access_token.expose_secret())
            .map_err(|_| refresh_login_error(AccountLoginError::InvalidToken))?;
        if metadata.chatgpt_user_id.as_deref() != account.upstream_user_id()
            || metadata.chatgpt_account_id.as_deref() != account.upstream_account_id()
            || metadata
                .chatgpt_user_id
                .as_deref()
                .is_none_or(str::is_empty)
            || metadata
                .chatgpt_account_id
                .as_deref()
                .is_none_or(str::is_empty)
        {
            return Err(refresh_login_error(AccountLoginError::InvalidToken));
        }
        let secret = CodexOAuthSecret {
            access_token: tokens.access_token.clone(),
            refresh_token: tokens.refresh_token.clone(),
            id_token: tokens.id_token.clone(),
        };
        let mut prepared = CodexCredentialAdmin
            .prepare_unresolved_oauth(UnresolvedCodexOAuthCredential {
                account_id: account.id().to_string(),
                name: account.name().to_owned(),
                installation_id: uuid::Uuid::new_v4().to_string(),
                secret,
                metadata,
                access_token_expires_at: parse_access_token_expiration(
                    tokens.access_token.expose_secret(),
                ),
                next_refresh_at: None,
                enabled: account.enabled(),
            })
            .map_err(|_| refresh_login_error(AccountLoginError::InvalidToken))?;
        prepared.credential = CodexCredentialCodec::with_oauth_context(
            &prepared.credential,
            Some(tokens.oauth_client_id.clone()),
            tokens.oauth_scope.clone(),
        )
        .map_err(|_| refresh_login_error(AccountLoginError::InvalidToken))?;
        let prepared = NewProviderAccount {
            account: prepared
                .account
                .with_outbound_proxy(account.outbound_proxy().cloned()),
            ..prepared
        };
        self.quota
            .verify_import_access(&prepared)
            .await
            .map_err(|error| {
                let error = match error {
                    CodexCredentialQuotaError::Upstream {
                        status: Some(429), ..
                    } => AccountLoginError::RateLimited,
                    CodexCredentialQuotaError::Upstream {
                        status: None | Some(500..=599),
                        ..
                    } => AccountLoginError::Network,
                    _ => AccountLoginError::InvalidToken,
                };
                refresh_login_error(error)
            })?;
        Ok(token_refresh(tokens, true))
    }
}

#[async_trait]
impl TokenRefresher for LoginTokenRefresher {
    async fn refresh(&self, refresh_token: &str) -> Result<TokenPair, RefreshFailure> {
        self.inner.refresh(refresh_token).await
    }

    async fn refresh_with_proxy(
        &self,
        refresh_token: &str,
        proxy: Option<&OutboundProxy>,
    ) -> Result<TokenPair, RefreshFailure> {
        self.inner.refresh_with_proxy(refresh_token, proxy).await
    }

    async fn refresh_with_client(
        &self,
        refresh_token: &str,
        oauth_client_id: Option<&str>,
        proxy: Option<&OutboundProxy>,
    ) -> Result<TokenPair, RefreshFailure> {
        self.refresh_with_context(refresh_token, oauth_client_id, proxy)
            .await
            .map(|result| result.tokens)
    }

    async fn refresh_with_context(
        &self,
        refresh_token: &str,
        oauth_client_id: Option<&str>,
        proxy: Option<&OutboundProxy>,
    ) -> Result<AccountTokenRefresh, RefreshFailure> {
        if oauth_client_id != Some(OFFICIAL_PLATFORM_OAUTH_CLIENT_ID) {
            return self
                .inner
                .refresh_with_context(refresh_token, oauth_client_id, proxy)
                .await;
        }
        gateway_egress::admit(proxy)
            .await
            .map_err(|_| refresh_login_error(AccountLoginError::Network))?;
        let refresh_token = SecretString::from(refresh_token);
        let tokens = self
            .executor
            .refresh(&refresh_token, OFFICIAL_PLATFORM_OAUTH_CLIENT_ID, proxy)
            .await
            .map_err(refresh_login_error)?;
        if !token_context_is_valid(&tokens)
            || tokens.oauth_client_id != OFFICIAL_PLATFORM_OAUTH_CLIENT_ID
        {
            return Err(refresh_login_error(AccountLoginError::InvalidToken));
        }
        Ok(token_refresh(tokens, false))
    }

    async fn refresh_account(
        &self,
        account: &ProviderAccount,
        refresh_token: &str,
        oauth_client_id: Option<&str>,
    ) -> Result<AccountTokenRefresh, RefreshFailure> {
        tokio::time::timeout(ACCOUNT_REFRESH_TIMEOUT, async {
            match self
                .refresh_with_context(refresh_token, oauth_client_id, account.outbound_proxy())
                .await
            {
                Err(failure @ RefreshFailure::InvalidGrant { .. }) => {
                    let Some(oauth_client_id) = oauth_client_id else {
                        return Err(failure);
                    };
                    let Some(store) = self.login_secrets.as_ref() else {
                        return Err(failure);
                    };
                    let Some(credentials) = store
                        .load(account.id())
                        .await
                        .map_err(refresh_login_error)?
                    else {
                        return Err(failure);
                    };
                    self.relogin(account, &credentials, oauth_client_id).await
                }
                result => result,
            }
        })
        .await
        .map_err(|_| refresh_login_error(AccountLoginError::Network))?
    }
}

fn token_refresh(tokens: AccountLoginTokens, reauthenticated: bool) -> AccountTokenRefresh {
    AccountTokenRefresh {
        tokens: TokenPair {
            access_token: Some(tokens.access_token.expose_secret().to_owned()),
            refresh_token: tokens
                .refresh_token
                .map(|token| token.expose_secret().to_owned()),
            id_token: tokens
                .id_token
                .map(|token| token.expose_secret().to_owned()),
        },
        oauth_client_id: Some(tokens.oauth_client_id),
        oauth_scope: tokens.oauth_scope,
        reauthenticated,
    }
}

fn refresh_login_error(error: AccountLoginError) -> RefreshFailure {
    match error {
        AccountLoginError::RefreshTokenRejected => RefreshFailure::InvalidGrant {
            message: Some("refresh_token_rejected".to_owned()),
            upstream: None,
        },
        AccountLoginError::Network
        | AccountLoginError::RateLimited
        | AccountLoginError::Unavailable => RefreshFailure::RetryableTransport {
            redacted: true,
            source: None,
            message: error.to_string(),
        },
        _ => RefreshFailure::Transport {
            redacted: true,
            source: None,
            message: Some(error.to_string()),
            upstream: None,
        },
    }
}

fn relogin_error(error: AccountLoginError) -> RefreshFailure {
    match error {
        AccountLoginError::ManualVerificationRequired | AccountLoginError::CredentialsRejected => {
            RefreshFailure::InvalidGrant {
                message: Some(error.to_string()),
                upstream: None,
            }
        }
        _ => refresh_login_error(error),
    }
}

pub(crate) fn map_admin_login_error(error: AccountLoginError) -> ProviderAdminError {
    let kind = match error {
        AccountLoginError::Network
        | AccountLoginError::RateLimited
        | AccountLoginError::Unavailable => ProviderAdminErrorKind::Unavailable,
        _ => ProviderAdminErrorKind::Invalid,
    };
    let message = match error {
        AccountLoginError::ManualVerificationRequired => "manual_verification_required",
        AccountLoginError::CredentialsRejected => "credentials_rejected",
        AccountLoginError::RefreshTokenRejected => "refresh_token_rejected",
        AccountLoginError::Network => "upstream_network_error",
        AccountLoginError::RateLimited => "upstream_rate_limited",
        AccountLoginError::InvalidToken => "token_response_invalid",
        AccountLoginError::Unavailable => "login_unavailable",
    };
    ProviderAdminError::new(kind).with_public_message(message)
}

fn access_token_claims(token: &str) -> Result<serde_json::Value, AccountLoginError> {
    if !valid_token(token) || token.matches('.').count() != 2 {
        return Err(AccountLoginError::InvalidToken);
    }
    let payload = token
        .split('.')
        .nth(1)
        .ok_or(AccountLoginError::InvalidToken)?;
    let payload = URL_SAFE_NO_PAD
        .decode(payload)
        .map_err(|_| AccountLoginError::InvalidToken)?;
    serde_json::from_slice(&payload).map_err(|_| AccountLoginError::InvalidToken)
}

fn valid_token(token: &str) -> bool {
    !token.is_empty()
        && token.len() <= MAX_TOKEN_BYTES
        && !token
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
}
