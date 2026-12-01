//! 授权中心复用冻结操作与单次提交回执，登录秘密仅进入加密账号存储

use super::CredentialsService;
use crate::{
    model::{
        AdminError, AdminErrorKind, MutationActor, MutationContext,
        account_authorization::LoginAccount,
        engines::{EngineOwner, EngineOwnerKind},
        oauth_operations::{
            ImportManagedToken, OAuthOperation, OAuthOperationView, StartOAuthOperation,
        },
        provider_credentials::{
            AuthorizationMutationTarget, AuthorizationOwnerBinding, AuthorizationReceiptKey,
            AuthorizationStarted, CompleteAuthorization, PendingAuthorizationMutation,
            ProviderDocument,
        },
    },
    ports::{
        engine::EngineHost, managed_routes::ManagedRouteStore,
        oauth_operations::OAuthOperationStore, proxy::ProxyProbe,
        subscription_sources::SubscriptionStore,
    },
};
use chrono::Utc;
use gateway_core::{
    account::{AccountLoginCredentials, OpaqueProviderData, ProviderAccountId},
    routing::ProviderKind,
};
use secrecy::ExposeSecret;
use std::{
    collections::BTreeSet,
    sync::{Arc, Mutex},
};

pub(super) struct ManagedAuthorizationPorts {
    pub(super) store: Arc<dyn OAuthOperationStore>,
    pub(super) sources: Arc<dyn SubscriptionStore>,
    pub(super) routes: Arc<dyn ManagedRouteStore>,
    pub(super) host: Arc<dyn EngineHost>,
    pub(super) probe: Arc<dyn ProxyProbe>,
    active: Mutex<BTreeSet<uuid::Uuid>>,
}

impl ManagedAuthorizationPorts {
    fn try_activate(&self, id: &str) -> Result<Option<ActiveAuthorization<'_>>, AdminError> {
        let id = uuid::Uuid::parse_str(id).map_err(|_| conflict())?;
        let mut active = self.active.lock().map_err(|_| unavailable())?;
        Ok(active.insert(id).then(|| ActiveAuthorization {
            active: &self.active,
            id,
        }))
    }

    pub(super) async fn verify_engine_start(
        &self,
        operation: &OAuthOperation,
        actor: &MutationActor,
        phase: &str,
    ) -> Result<(), AdminError> {
        let current = self
            .store
            .get(&operation.request.operation_id, actor)
            .await
            .map_err(error)?
            .ok_or_else(conflict)?;
        if current.phase != phase
            || current.expires_at <= Utc::now()
            || current.planned_account_id != operation.planned_account_id
        {
            return Err(conflict());
        }
        Ok(())
    }
}

/// 同一授权的启机、交换和回收共享活动标记，请求取消时随作用域释放
struct ActiveAuthorization<'a> {
    active: &'a Mutex<BTreeSet<uuid::Uuid>>,
    id: uuid::Uuid,
}
impl Drop for ActiveAuthorization<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.active.lock() {
            active.remove(&self.id);
        }
    }
}

pub(super) fn unavailable() -> AdminError {
    AdminError::new(AdminErrorKind::Unavailable, "授权操作服务暂时失联")
}
pub(super) fn conflict() -> AdminError {
    AdminError::conflict("授权归属或出口条件已变化，请读取当前回执")
}
fn busy() -> AdminError {
    AdminError::conflict("授权操作正在执行，请读取当前回执")
}
pub(super) fn operation_id(id: &str) -> Result<String, AdminError> {
    uuid::Uuid::parse_str(id)
        .map(|id| id.to_string())
        .map_err(|_| AdminError::invalid("操作标识需为UUID"))
}
pub(super) fn error(error: crate::ports::store::AdminStoreError) -> AdminError {
    super::super::map_store_error(error, "oauth operation")
}

enum AuthorizationInput {
    OAuth,
    AccessToken(String),
    Document(ProviderDocument),
    Login(AccountLoginCredentials),
}
impl AuthorizationInput {
    fn immediate(&self) -> bool {
        !matches!(self, Self::OAuth)
    }
    fn prefix(&self) -> &'static str {
        if matches!(self, Self::Login(_)) {
            "account-login"
        } else {
            "token-import"
        }
    }
    fn failure_reason(&self) -> &'static str {
        match self {
            Self::OAuth => "start_failed",
            Self::Login(_) => "login_rejected",
            _ => "token_import_rejected",
        }
    }
}

fn safe_authorization_reason<'a>(message: Option<&'a str>, fallback: &'static str) -> &'a str {
    match message {
        Some(
            reason @ ("token_import_rejected"
            | "login_rejected"
            | "manual_verification_required"
            | "credentials_rejected"
            | "refresh_token_rejected"
            | "upstream_network_error"
            | "upstream_rate_limited"
            | "token_response_invalid"
            | "login_unavailable"),
        ) => reason,
        _ => fallback,
    }
}

fn token_value_valid(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 16384
        && !value.chars().any(|c| c.is_whitespace() || c.is_control())
}

impl CredentialsService {
    #[must_use]
    pub fn with_managed_authorization(
        mut self,
        store: Option<Arc<dyn OAuthOperationStore>>,
        sources: Option<Arc<dyn SubscriptionStore>>,
        routes: Option<Arc<dyn ManagedRouteStore>>,
        host: Arc<dyn EngineHost>,
        probe: Arc<dyn ProxyProbe>,
    ) -> Self {
        self.managed = store
            .zip(sources)
            .zip(routes)
            .map(|((store, sources), routes)| ManagedAuthorizationPorts {
                store,
                sources,
                routes,
                host,
                probe,
                active: Mutex::new(BTreeSet::new()),
            });
        self
    }
    pub(super) fn managed(&self) -> Result<&ManagedAuthorizationPorts, AdminError> {
        self.managed.as_ref().ok_or_else(unavailable)
    }

    pub async fn oauth_operation(
        &self,
        id: &str,
        context: &MutationContext,
    ) -> Result<OAuthOperationView, AdminError> {
        let id = operation_id(id)?;
        Ok(self
            .managed()?
            .store
            .get(&id, &context.actor)
            .await
            .map_err(error)?
            .map_or_else(
                || OAuthOperationView::unknown(id),
                |operation| operation.view(true),
            ))
    }

    pub async fn start_oauth_operation(
        &self,
        request: StartOAuthOperation,
        context: &MutationContext,
    ) -> Result<OAuthOperationView, AdminError> {
        self.start_managed_operation(request, AuthorizationInput::OAuth, context)
            .await
    }

    pub async fn import_managed_token(
        &self,
        command: ImportManagedToken,
        context: &MutationContext,
    ) -> Result<OAuthOperationView, AdminError> {
        let explicit_values = [
            &command.access_token,
            &command.refresh_token,
            &command.id_token,
            &command.api_key,
        ];
        if explicit_values.iter().any(|value| {
            value
                .as_deref()
                .is_some_and(|value| !token_value_valid(value))
        }) {
            return Err(AdminError::invalid("请输入有效的账号凭据"));
        }
        let legacy_access = command.provider == "openai"
            && command.account_id.is_none()
            && command.data.is_none()
            && command.refresh_token.is_none()
            && command.id_token.is_none()
            && command.oauth_client_id.is_none()
            && command.oauth_scope.is_none()
            && command.api_key.is_none();
        let input = if legacy_access {
            AuthorizationInput::AccessToken(
                command
                    .access_token
                    .ok_or_else(|| AdminError::invalid("请输入账号凭据"))?,
            )
        } else if let Some(data) = command.data {
            if explicit_values.iter().any(|value| value.is_some())
                || command.oauth_client_id.is_some()
                || command.oauth_scope.is_some()
            {
                return Err(AdminError::invalid("请选择单份 JSON 文档或令牌字段输入"));
            }
            AuthorizationInput::Document(ProviderDocument::new(data))
        } else {
            let mut values = serde_json::Map::new();
            for (key, value) in [
                ("access_token", command.access_token),
                ("refresh_token", command.refresh_token),
                ("id_token", command.id_token),
                ("oauth_client_id", command.oauth_client_id),
                ("oauth_scope", command.oauth_scope),
                ("api_key", command.api_key),
            ] {
                if let Some(value) = value {
                    values.insert(key.into(), serde_json::Value::String(value));
                }
            }
            if values.is_empty() {
                return Err(AdminError::invalid("请输入账号凭据"));
            }
            AuthorizationInput::Document(ProviderDocument::new(OpaqueProviderData::new(values)))
        };
        self.start_managed_operation(
            StartOAuthOperation {
                operation_id: command.operation_id,
                provider: command.provider,
                name: command.name,
                account_id: command.account_id,
                source_id: command.source_id,
                node_id: command.node_id,
                egress_mode: command.egress_mode,
                proxy_id: command.proxy_id,
            },
            input,
            context,
        )
        .await
    }

    pub async fn login_account(
        &self,
        command: LoginAccount,
        context: &MutationContext,
    ) -> Result<OAuthOperationView, AdminError> {
        if command.provider != "openai"
            || command.email.trim().is_empty()
            || command.login_secret.expose_secret().is_empty()
        {
            return Err(AdminError::invalid("请输入 OpenAI 邮箱与登录凭据"));
        }
        let credentials = AccountLoginCredentials {
            email: command.email.trim().to_owned(),
            login_secret: command.login_secret,
            totp_secret: command.totp_secret,
        };
        self.start_managed_operation(
            StartOAuthOperation {
                operation_id: command.operation_id,
                provider: command.provider,
                name: command.name,
                account_id: command.account_id,
                source_id: command.source_id,
                node_id: command.node_id,
                egress_mode: command.egress_mode,
                proxy_id: command.proxy_id,
            },
            AuthorizationInput::Login(credentials),
            context,
        )
        .await
    }

    async fn start_managed_operation(
        &self,
        mut request: StartOAuthOperation,
        input: AuthorizationInput,
        context: &MutationContext,
    ) -> Result<OAuthOperationView, AdminError> {
        let ports = self.managed()?;
        request.operation_id = operation_id(&request.operation_id)?;
        if !matches!(request.provider.as_str(), "openai" | "xai")
            || request.name.trim().is_empty()
            || request.name.chars().count() > 100
            || request.name.chars().any(char::is_control)
        {
            return Err(AdminError::invalid("服务商与授权名称需为有效值"));
        }
        request.name = request.name.trim().to_owned();
        let active = ports.try_activate(&request.operation_id)?;
        if let Some(existing) = ports
            .store
            .get(&request.operation_id, &context.actor)
            .await
            .map_err(error)?
        {
            if existing.request != request {
                return Err(conflict());
            }
            return Ok(existing.view(true));
        }
        let Some(_active) = active else {
            return Ok(OAuthOperationView::unknown(request.operation_id));
        };
        let kind = ProviderKind::new(request.provider.clone()).map_err(|_| conflict())?;
        self.for_provider(&kind)?;
        let operation = self
            .freeze_account_authorization(request, &kind, context)
            .await?;
        let (mut operation, created) = ports.store.begin(operation).await.map_err(error)?;
        if !created {
            return Ok(operation.view(true));
        }
        let immediate = input.immediate();
        let failure_reason = input.failure_reason();
        let prefix = input.prefix();
        let mut exchange_claimed = false;
        let result = async {
            let (proxy, observation) = self
                .selected_authorization_proxy(&mut operation, context, "preparing", true)
                .await?;
            let target = if operation.is_new() {
                AuthorizationMutationTarget::Create {
                    name: operation.request.name.clone(),
                }
            } else {
                AuthorizationMutationTarget::Reauthorize {
                    account_id: ProviderAccountId::new(operation.planned_account_id.clone())
                        .map_err(|_| conflict())?,
                }
            };
            let pending = PendingAuthorizationMutation::new(
                kind.clone(),
                target,
                AuthorizationOwnerBinding::from_context(context),
            )
            .with_outbound_proxy(proxy)
            .with_outbound_proxy_id(
                (!operation.proxy_id.is_empty()).then(|| operation.proxy_id.clone()),
            )
            .with_managed_authorization(operation.request.operation_id.clone());
            let scope = self.for_provider(&kind)?;
            if matches!(input, AuthorizationInput::OAuth) {
                let started = scope
                    .provider
                    .start_authorization(pending)
                    .await
                    .map_err(|error| super::super::map_provider_error(error, "oauth operation"))?;
                let ready = ports
                    .store
                    .ready_selected(
                        &operation.request.operation_id,
                        &context.actor,
                        started,
                        observation,
                    )
                    .await
                    .map_err(error)?;
                return Ok(ready.view(true));
            }
            let id = &operation.request.operation_id;
            let flow_id = format!("{prefix}:{id}");
            ports
                .store
                .ready_selected(
                    id,
                    &context.actor,
                    AuthorizationStarted {
                        flow_id: flow_id.clone(),
                        authorization_url: String::new(),
                        expires_at: operation.expires_at,
                    },
                    observation,
                )
                .await
                .map_err(error)?;
            ports
                .store
                .claim(id, &context.actor)
                .await
                .map_err(error)?
                .ok_or_else(conflict)?;
            exchange_claimed = true;
            let account_id = ProviderAccountId::new(operation.planned_account_id.clone())
                .map_err(|_| conflict())?;
            let mut login_credentials = None;
            let prepared = match input {
                AuthorizationInput::AccessToken(access_token) => {
                    scope
                        .provider
                        .prepare_managed_token_import(pending, account_id, access_token)
                        .await
                }
                AuthorizationInput::Document(document) => {
                    scope
                        .provider
                        .prepare_managed_credential_import(pending, account_id, document)
                        .await
                }
                AuthorizationInput::Login(credentials) => {
                    let prepared = scope
                        .provider
                        .prepare_account_login(pending, account_id, credentials.clone())
                        .await;
                    login_credentials = Some(credentials);
                    prepared
                }
                AuthorizationInput::OAuth => unreachable!(),
            };
            let prepared = match prepared {
                Ok(prepared) => prepared,
                Err(provider_error) => {
                    let reason =
                        safe_authorization_reason(provider_error.public_message(), failure_reason);
                    ports
                        .store
                        .fail(id, &context.actor, reason)
                        .await
                        .map_err(error)?;
                    return Err(super::super::map_provider_error(
                        provider_error,
                        "account authorization",
                    ));
                }
            };
            let prepared = super::super::validate_authorization_commit(
                &kind,
                context,
                prepared,
                "account authorization",
            )
            .await?;
            let key = AuthorizationReceiptKey::new(kind.clone(), &flow_id, context)?;
            let outcome = if let Some(credentials) = login_credentials {
                super::super::commit_authorization_with_login(
                    self.accounts.as_ref(),
                    prepared,
                    key,
                    credentials,
                    context,
                    "account login",
                )
                .await?
            } else {
                super::super::commit_authorization(
                    self.accounts.as_ref(),
                    prepared,
                    key,
                    None,
                    context,
                    "credential import",
                )
                .await?
            };
            self.publish_authorization(&scope.provider, outcome, &context.request_id)
                .await?;
            self.oauth_operation(id, context).await
        }
        .await;
        if result.is_err() {
            let reason = if immediate && exchange_claimed {
                "completion_unknown"
            } else {
                failure_reason
            };
            let _ = ports
                .store
                .fail(&operation.request.operation_id, &context.actor, reason)
                .await;
            self.reclaim_authorization(&operation, &context.actor)
                .await?;
            if immediate {
                return self
                    .oauth_operation(&operation.request.operation_id, context)
                    .await;
            }
        }
        result
    }

    pub async fn complete_oauth_operation(
        &self,
        id: &str,
        callback_url: String,
        context: &MutationContext,
    ) -> Result<OAuthOperationView, AdminError> {
        let id = operation_id(id)?;
        let ports = self.managed()?;
        let Some(_active) = ports.try_activate(&id)? else {
            return self.oauth_operation(&id, context).await;
        };
        let Some(mut operation) = ports.store.get(&id, &context.actor).await.map_err(error)? else {
            return Ok(OAuthOperationView::unknown(id));
        };
        if operation.phase != "pending"
            || operation.expires_at <= Utc::now()
            || operation.flow_id.as_deref().is_some_and(|flow| {
                flow.starts_with("token-import:") || flow.starts_with("account-login:")
            })
        {
            return Ok(operation.view(false));
        }
        if callback_url.is_empty()
            || callback_url.len() > 16384
            || callback_url.chars().any(char::is_control)
        {
            return Err(AdminError::invalid("回调地址需为有效单行文本"));
        }
        let Some(claimed) = ports
            .store
            .claim(&id, &context.actor)
            .await
            .map_err(error)?
        else {
            return self.oauth_operation(&id, context).await;
        };
        operation = claimed;
        let result = async {
            self.selected_authorization_proxy(&mut operation, context, "completing", false)
                .await?;
            let kind =
                ProviderKind::new(operation.request.provider.clone()).map_err(|_| conflict())?;
            let scope = self.for_provider(&kind)?;
            let flow_id = operation.flow_id.clone().ok_or_else(unavailable)?;
            let key = AuthorizationReceiptKey::new(kind.clone(), &flow_id, context)?;
            let prepared = scope
                .provider
                .complete_authorization(CompleteAuthorization {
                    settings: None,
                    context: context.clone(),
                    flow_id,
                    callback_url,
                })
                .await
                .map_err(|error| super::super::map_provider_error(error, "oauth operation"))?;
            if prepared.pending.managed_authorization() != Some(id.as_str()) {
                prepared.abort().await?;
                return Err(conflict());
            }
            let prepared = super::super::validate_authorization_commit(
                &kind,
                context,
                prepared,
                "oauth operation",
            )
            .await?;
            let outcome = super::super::commit_authorization(
                self.accounts.as_ref(),
                prepared,
                key,
                None,
                context,
                "oauth operation",
            )
            .await?;
            self.publish_authorization(&scope.provider, outcome, &context.request_id)
                .await?;
            Ok::<(), AdminError>(())
        }
        .await;
        if result.is_err() {
            let _ = ports
                .store
                .fail(&id, &context.actor, "completion_unknown")
                .await;
            if let Some(current) = ports.store.get(&id, &context.actor).await.map_err(error)? {
                self.reclaim_authorization(&current, &context.actor).await?;
            }
        }
        self.oauth_operation(&id, context).await
    }

    pub async fn cancel_oauth_operation(
        &self,
        id: &str,
        context: &MutationContext,
    ) -> Result<OAuthOperationView, AdminError> {
        let id = operation_id(id)?;
        let ports = self.managed()?;
        let _active = ports.try_activate(&id)?.ok_or_else(busy)?;
        if ports
            .store
            .get(&id, &context.actor)
            .await
            .map_err(error)?
            .is_none()
        {
            return Ok(OAuthOperationView::unknown(id));
        }
        let operation = ports
            .store
            .cancel(&id, &context.actor)
            .await
            .map_err(error)?;
        self.reclaim_authorization(&operation, &context.actor)
            .await?;
        Ok(operation.view(false))
    }
    pub async fn reclaim_expired_oauth_reservation(
        &self,
        id: &str,
        context: &MutationContext,
    ) -> Result<String, AdminError> {
        let id = operation_id(id)?;
        let ports = self.managed()?;
        let _active = ports.try_activate(&id)?.ok_or_else(busy)?;
        let operation = ports
            .store
            .cancel_expired_reservation(&id, context)
            .await
            .map_err(error)?;
        self.reclaim_authorization(&operation, &operation.owner)
            .await?;
        Ok(id)
    }
    async fn reclaim_authorization(
        &self,
        operation: &OAuthOperation,
        owner: &MutationActor,
    ) -> Result<(), AdminError> {
        if operation.egress_mode != "subscription_node" {
            return Ok(());
        }
        let ports = self.managed()?;
        if ports
            .store
            .reclaimable(&operation.request.operation_id, owner)
            .await
            .map_err(error)?
        {
            let owner = EngineOwner {
                kind: EngineOwnerKind::Account,
                id: operation.planned_account_id.clone(),
            };
            ports
                .host
                .discard_authorization(&owner.entry_id())
                .await
                .map_err(|_| unavailable())?;
        }
        Ok(())
    }
}
