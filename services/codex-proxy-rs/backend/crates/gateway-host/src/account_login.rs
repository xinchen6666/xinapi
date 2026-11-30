//! 账号登录与刷新的一次性 JSON 子进程执行器

use std::{path::PathBuf, process::Stdio, time::Duration};

use futures::future::BoxFuture;
use gateway_core::account::{
    AccountLoginCredentials, AccountLoginError, AccountLoginExecutor, AccountLoginTokens,
    OutboundProxy,
};
use secrecy::{ExposeSecret as _, ExposeSecretMut as _, SecretBox, SecretString};
use serde::{Deserialize, Serialize};
use tokio::{
    io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader},
    process::Command,
};

const MAX_MESSAGE_BYTES: usize = 1024 * 1024;
const WORKER_LIFETIME: Duration = Duration::from_secs(155);
const PLATFORM_CLIENT_ID: &str = "app_2SKx67EdpoN0G6j64rFvigXD";
const CODEX_CLIENT_ID: &str = "app_EMoamEEZ73f0CkXaXp7hrann";

/// 组合根提供可信解释器和脚本位置，秘密只进入 stdin
pub struct PythonAccountLoginExecutor {
    python: PathBuf,
    worker_script: PathBuf,
    login_client_id: &'static str,
}

impl PythonAccountLoginExecutor {
    #[must_use]
    pub fn new(python: PathBuf, worker_script: PathBuf) -> Self {
        Self {
            python,
            worker_script,
            login_client_id: CODEX_CLIENT_ID,
        }
    }

    /// 初始账号采用 Codex，显式部署配置仅可选择已实现的固定 OAuth 客户端
    pub fn with_login_client_id(mut self, client_id: &str) -> Result<Self, AccountLoginError> {
        self.login_client_id = profile(client_id)?.0;
        Ok(self)
    }

    async fn execute(
        &self,
        action: &'static str,
        credentials: Option<&AccountLoginCredentials>,
        refresh_token: Option<&SecretString>,
        client_id: &str,
        proxy: Option<&OutboundProxy>,
    ) -> Result<AccountLoginTokens, AccountLoginError> {
        let (_, token_endpoint) = profile(client_id)?;
        let destination = "https://auth.openai.com/"
            .parse()
            .map_err(|_| AccountLoginError::Unavailable)?;
        let effective = gateway_egress::for_destination(proxy, &destination)
            .map_err(|_| AccountLoginError::Unavailable)?;
        gateway_egress::admit(proxy.or(effective))
            .await
            .map_err(|_| AccountLoginError::Unavailable)?;
        // 两种代理模式共享 worker 传输分支，来源归属仍由 Store 持有
        let request = WorkerRequest {
            action,
            egress_mode: if effective.is_some() {
                "custom_proxy"
            } else {
                "direct"
            },
            proxy_url: effective.map_or("", OutboundProxy::expose_url),
            email: credentials.map(|value| value.email.as_str()),
            login_secret: credentials.map(|value| value.login_secret.expose_secret()),
            totp_secret: credentials
                .and_then(|value| value.totp_secret.as_ref())
                .map(|value| value.expose_secret()),
            refresh_token: refresh_token.map(|value| value.expose_secret()),
            oauth_client_id: client_id,
        };
        let request = SecretBox::new(Box::new(
            serde_json::to_vec(&request).map_err(|_| AccountLoginError::Unavailable)?,
        ));
        if request.expose_secret().len() > MAX_MESSAGE_BYTES {
            return Err(AccountLoginError::Unavailable);
        }
        let deadline = tokio::time::Instant::now() + WORKER_LIFETIME;
        let mut child = Command::new(&self.python)
            .arg("-B")
            .arg(&self.worker_script)
            .arg("--admission")
            .env_clear()
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| AccountLoginError::Unavailable)?;
        let (keepalive, cancelled) = tokio::sync::oneshot::channel::<()>();
        let client_id = client_id.to_owned();
        let frozen_proxy = proxy.or(effective).cloned();
        // 调用方释放通知执行任务，任务持有 Child 直到终止和回收
        let execution = tokio::spawn(async move {
            let result = tokio::select! {
                biased;
                _ = cancelled => Err(AccountLoginError::Unavailable),
                result = tokio::time::timeout_at(deadline, async {
                    let mut input = child.stdin.take().ok_or(AccountLoginError::Unavailable)?;
                    let mut output = BufReader::new(child.stdout.take().ok_or(AccountLoginError::Unavailable)?);
                    input.write_all(request.expose_secret()).await.map_err(|_| AccountLoginError::Unavailable)?;
                    input.write_all(b"\n").await.map_err(|_| AccountLoginError::Unavailable)?;
                    let mut total = 0usize;
                    let mut permits = 0u32;
                    loop {
                        let mut frame = SecretBox::new(Box::new(Vec::new()));
                        let read = (&mut output).take((MAX_MESSAGE_BYTES + 1) as u64)
                            .read_until(b'\n', frame.expose_secret_mut()).await
                            .map_err(|_| AccountLoginError::Unavailable)?;
                        total = total.checked_add(read).ok_or(AccountLoginError::InvalidToken)?;
                        if read == 0 || total > MAX_MESSAGE_BYTES {
                            return Err(AccountLoginError::InvalidToken);
                        }
                        let event: serde_json::Value = serde_json::from_slice(frame.expose_secret())
                            .map_err(|_| AccountLoginError::InvalidToken)?;
                        if event.get("event").and_then(serde_json::Value::as_str) == Some("admission") {
                            permits += 1;
                            if permits > 64 || event.as_object().is_none_or(|value| value.len() != 2)
                                || !matches!(event.get("stage").and_then(serde_json::Value::as_str),
                                    Some("authorize" | "sentinel" | "password" | "mfa" | "token" | "refresh")) {
                                return Err(AccountLoginError::InvalidToken);
                            }
                            gateway_egress::admit(frozen_proxy.as_ref()).await
                                .map_err(|_| AccountLoginError::Unavailable)?;
                            input.write_all(b"{\"allowed\":true}\n").await
                                .map_err(|_| AccountLoginError::Unavailable)?;
                            input.flush().await.map_err(|_| AccountLoginError::Unavailable)?;
                            continue;
                        }
                        input.shutdown().await.map_err(|_| AccountLoginError::Unavailable)?;
                        drop(input);
                        let status = child.wait().await.map_err(|_| AccountLoginError::Unavailable)?;
                        if !status.success() {
                            return Err(AccountLoginError::Unavailable);
                        }
                        break decode_response(frame.expose_secret(), action, &client_id, token_endpoint);
                    }
                }) => match result {
                    Ok(result) => result,
                    Err(_) => Err(AccountLoginError::Unavailable),
                },
            };
            if result.is_err() {
                let _ = child.kill().await;
            }
            let _ = child.wait().await;
            result
        });
        let result = execution
            .await
            .map_err(|_| AccountLoginError::Unavailable)?;
        drop(keepalive);
        result
    }
}

impl AccountLoginExecutor for PythonAccountLoginExecutor {
    fn login<'a>(
        &'a self,
        credentials: &'a AccountLoginCredentials,
        proxy: Option<&'a OutboundProxy>,
    ) -> BoxFuture<'a, Result<AccountLoginTokens, AccountLoginError>> {
        self.login_for_client(credentials, self.login_client_id, proxy)
    }

    fn login_for_client<'a>(
        &'a self,
        credentials: &'a AccountLoginCredentials,
        oauth_client_id: &'a str,
        proxy: Option<&'a OutboundProxy>,
    ) -> BoxFuture<'a, Result<AccountLoginTokens, AccountLoginError>> {
        Box::pin(self.execute("login", Some(credentials), None, oauth_client_id, proxy))
    }

    fn refresh<'a>(
        &'a self,
        refresh_token: &'a SecretString,
        oauth_client_id: &'a str,
        proxy: Option<&'a OutboundProxy>,
    ) -> BoxFuture<'a, Result<AccountLoginTokens, AccountLoginError>> {
        Box::pin(self.execute("refresh", None, Some(refresh_token), oauth_client_id, proxy))
    }
}

#[derive(Serialize)]
struct WorkerRequest<'a> {
    action: &'static str,
    egress_mode: &'static str,
    proxy_url: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    email: Option<&'a str>,
    #[serde(rename = "password", skip_serializing_if = "Option::is_none")]
    login_secret: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    totp_secret: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    refresh_token: Option<&'a str>,
    oauth_client_id: &'a str,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkerResponse {
    ok: bool,
    access_token: Option<String>,
    refresh_token: Option<String>,
    id_token: Option<String>,
    expires_in: Option<u64>,
    oauth_client_id: Option<String>,
    oauth_scope: Option<String>,
    token_endpoint: Option<String>,
    id_token_nonce: Option<String>,
    error: Option<String>,
    stage: Option<String>,
    upstream_status: Option<u16>,
}

fn profile(client_id: &str) -> Result<(&'static str, &'static str), AccountLoginError> {
    match client_id {
        CODEX_CLIENT_ID => Ok((CODEX_CLIENT_ID, "https://auth.openai.com/oauth/token")),
        PLATFORM_CLIENT_ID => Ok((
            PLATFORM_CLIENT_ID,
            "https://auth.openai.com/api/accounts/oauth/token",
        )),
        _ => Err(AccountLoginError::InvalidToken),
    }
}

fn decode_response(
    raw: &[u8],
    action: &str,
    client_id: &str,
    token_endpoint: &str,
) -> Result<AccountLoginTokens, AccountLoginError> {
    let response: WorkerResponse =
        serde_json::from_slice(raw).map_err(|_| AccountLoginError::InvalidToken)?;
    if !response.ok {
        return Err(match response.error.as_deref() {
            Some("manual_verification_required") => AccountLoginError::ManualVerificationRequired,
            Some("credentials_rejected" | "credentials_invalid" | "totp_secret_invalid") => {
                AccountLoginError::CredentialsRejected
            }
            Some("refresh_token_rejected")
                if action == "refresh" && matches!(response.upstream_status, Some(400 | 401)) =>
            {
                AccountLoginError::RefreshTokenRejected
            }
            Some("upstream_network_error") => AccountLoginError::Network,
            Some("upstream_rate_limited") => AccountLoginError::RateLimited,
            Some("token_response_invalid" | "upstream_response_invalid") => {
                AccountLoginError::InvalidToken
            }
            _ => AccountLoginError::Unavailable,
        });
    }
    if response.oauth_client_id.as_deref() != Some(client_id)
        || response.token_endpoint.as_deref() != Some(token_endpoint)
        || response.expires_in == Some(0)
        || response.error.is_some()
        || response.stage.is_some()
        || response.upstream_status.is_some()
        || response
            .oauth_scope
            .as_ref()
            .is_some_and(|scope| scope.len() > 2048 || scope.chars().any(char::is_control))
    {
        return Err(AccountLoginError::InvalidToken);
    }
    let access_token = token(
        response
            .access_token
            .ok_or(AccountLoginError::InvalidToken)?,
        16384,
    )?;
    let refresh_token = response
        .refresh_token
        .map(|value| token(value, 16384))
        .transpose()?;
    let id_token = response
        .id_token
        .map(|value| token(value, 16384))
        .transpose()?;
    let id_token_nonce = response
        .id_token_nonce
        .map(|value| token(value, 256))
        .transpose()?;
    if action == "login" && id_token_nonce.is_none() {
        return Err(AccountLoginError::InvalidToken);
    }
    Ok(AccountLoginTokens {
        access_token,
        refresh_token,
        id_token,
        expires_in: response.expires_in,
        oauth_client_id: response
            .oauth_client_id
            .ok_or(AccountLoginError::InvalidToken)?,
        oauth_scope: response.oauth_scope,
        token_endpoint: response
            .token_endpoint
            .ok_or(AccountLoginError::InvalidToken)?,
        id_token_nonce,
    })
}

fn token(value: String, maximum_bytes: usize) -> Result<SecretString, AccountLoginError> {
    if value.is_empty()
        || value.len() > maximum_bytes
        || value
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        Err(AccountLoginError::InvalidToken)
    } else {
        Ok(value.into())
    }
}
