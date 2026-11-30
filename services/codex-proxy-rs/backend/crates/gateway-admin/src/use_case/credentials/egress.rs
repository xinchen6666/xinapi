//! 既有账号的显式出口保存与订阅节点发布编排

use std::sync::Arc;

use gateway_core::account::{OutboundProxy, ProviderAccountId};

use super::super::{
    managed_routes::{DefaultManagedRoutesService, ManagedRoutesService},
    map_provider_error, map_store_error, notify_account_facts_changed, publish_committed,
};
use super::CredentialsService;
use crate::{
    model::{
        AdminError, AdminErrorKind, MutationContext,
        account_authorization::{
            AccountAuthorizationFacts, AccountEgressMode, AccountEgressResult,
            PreparedAccountEgress, UpdateAccountEgress,
        },
        engines::{EngineOwner, EngineOwnerKind, EngineServiceError},
        managed_routes::{ManagedRoute, PrepareRoute, RoutePhase},
    },
    ports::{
        engine::EngineHost,
        provider::ProviderAdmin,
        store::{AdminStoreError, SettingsStore},
    },
};

pub(super) struct SavedAccountEgressPorts {
    routes: Arc<DefaultManagedRoutesService>,
    settings: Arc<dyn SettingsStore>,
    host: Arc<dyn EngineHost>,
}

impl CredentialsService {
    #[must_use]
    pub(crate) fn with_account_egress(
        mut self,
        routes: Arc<DefaultManagedRoutesService>,
        settings: Arc<dyn SettingsStore>,
        host: Arc<dyn EngineHost>,
    ) -> Self {
        self.account_egress = Some(SavedAccountEgressPorts {
            routes,
            settings,
            host,
        });
        self
    }

    /// 保存既有账号的显式出口，订阅节点复用候选准备与批准发布
    ///
    /// # Errors
    ///
    /// 参数缺失、账号状态冲突或出口发布失败时返回安全错误
    pub async fn update_account_egress(
        &self,
        command: UpdateAccountEgress,
        context: &MutationContext,
    ) -> Result<AccountEgressResult, AdminError> {
        validate_selection(&command)?;
        let account = ProviderAccountId::new(command.account_id.clone())
            .map_err(|_| AdminError::invalid("请提供有效的账号标识"))?;
        let ports = self
            .account_egress
            .as_ref()
            .ok_or_else(|| AdminError::unavailable("账号出口服务暂缺，请读取当前账号配置"))?;
        if command.egress_mode == AccountEgressMode::SubscriptionNode {
            self.update_subscription_account_egress(&account, command, ports, context)
                .await
        } else {
            self.update_explicit_account_egress(&account, command, ports, context)
                .await
        }
    }

    async fn update_explicit_account_egress(
        &self,
        account: &ProviderAccountId,
        command: UpdateAccountEgress,
        ports: &SavedAccountEgressPorts,
        context: &MutationContext,
    ) -> Result<AccountEgressResult, AdminError> {
        let _guard = ports.routes.lock_account(account.as_str())?;
        let (provider, facts) = self.saved_account_egress(account).await?;
        let retained = retained_route(ports, account.as_str()).await?;
        let (proxy_id, proxy) = if let Some(id) = command.proxy_id {
            let saved = self.proxies.get(&id).await.map_err(store_error)?;
            if !saved.enabled || saved.proxy.is_managed() || saved.proxy.is_direct() {
                return Err(AdminError::invalid("请选择已启用的自定义代理"));
            }
            (Some(saved.id), saved.proxy)
        } else {
            (None, OutboundProxy::direct())
        };
        let result = self
            .accounts
            .commit_account_egress(
                PreparedAccountEgress {
                    account_id: account.as_str().to_owned(),
                    egress_mode: command.egress_mode,
                    proxy_id,
                    proxy,
                    expected_generation: facts.route_generation,
                },
                context,
            )
            .await
            .map_err(store_error)?;
        notify_account_facts_changed(
            self.upstream_info.as_deref(),
            provider.as_ref(),
            std::slice::from_ref(account),
        )
        .await;
        publish_committed(self.snapshot.as_ref(), result.config_revision)
            .await
            .map_err(saved_state_error)?;
        // 保留批准节点与路由历史；新出口发布后回收旧账号入口的进程
        if let Some(node) = retained.and_then(|route| route.current) {
            let owner = EngineOwner {
                kind: EngineOwnerKind::Account,
                id: account.as_str().to_owned(),
            };
            match ports.host.stop_account(&owner.entry_id(), &node).await {
                Ok(_) | Err(EngineServiceError::UnknownEntry) => {}
                Err(error) => return Err(saved_state_error(error)),
            }
        }
        Ok(result)
    }

    async fn update_subscription_account_egress(
        &self,
        account: &ProviderAccountId,
        command: UpdateAccountEgress,
        ports: &SavedAccountEgressPorts,
        context: &MutationContext,
    ) -> Result<AccountEgressResult, AdminError> {
        let (provider, expected_generation) = {
            let _guard = ports.routes.lock_account(account.as_str())?;
            let (provider, facts) = self.saved_account_egress(account).await?;
            let retained = retained_route(ports, account.as_str()).await?;
            (
                provider,
                facts
                    .route_generation
                    .max(retained.map_or(0, |route| route.generation)),
            )
        };
        let operation_id = uuid::Uuid::new_v4().to_string();
        // 准备与批准各自拥有同一账号操作保护，此处按阶段释放读取保护
        ports
            .routes
            .prepare(
                PrepareRoute {
                    operation_id: operation_id.clone(),
                    account_id: account.as_str().to_owned(),
                    expected_generation,
                    source_id: command
                        .source_id
                        .ok_or_else(|| AdminError::invalid("请选择已批准的订阅来源与节点"))?,
                    node_id: command
                        .node_id
                        .ok_or_else(|| AdminError::invalid("请选择已批准的订阅来源与节点"))?,
                },
                context,
            )
            .await?;
        ports.routes.approve(&operation_id, context).await?;
        let guard = ports.routes.lock_account(account.as_str());
        // 批准后优先清理旧连接与缓存，再读取持久发布结果
        notify_account_facts_changed(
            self.upstream_info.as_deref(),
            provider.as_ref(),
            std::slice::from_ref(account),
        )
        .await;
        let _guard = guard.map_err(|error| {
            AdminError::conflict("账号出口操作已记录，请读取最新账号配置").with_source(error)
        })?;
        let facts = self
            .account_egress_facts(account)
            .await
            .map_err(saved_state_error)?;
        let receipt = ports
            .routes
            .operation(&operation_id)
            .await
            .map_err(saved_state_error)?;
        let route = receipt
            .route
            .ok_or_else(|| AdminError::unavailable("账号出口已保存，请读取最新账号与引擎状态"))?;
        let revision = ports
            .settings
            .load_runtime_settings()
            .await
            .map_err(saved_state_error)?
            .config_revision;
        publish_committed(self.snapshot.as_ref(), revision)
            .await
            .map_err(saved_state_error)?;
        if receipt.operation.phase != RoutePhase::Applied
            || facts.egress_mode != AccountEgressMode::SubscriptionNode
            || facts.route_generation != route.generation
            || expected_generation.checked_add(1) != Some(route.generation)
            || route.current.as_ref() != Some(&receipt.operation.candidate)
            || route.proxy_id.is_none()
            || route.account_proxy_id != route.proxy_id
            || route.proxy_enabled != Some(true)
            || route.applying_operation_id.is_some()
        {
            return Err(AdminError::conflict(
                "账号出口已进入后续状态，请读取最新账号与引擎状态",
            ));
        }
        if receipt.requires_reconciliation {
            return Err(AdminError::unavailable(
                "账号出口已保存，请读取最新账号与引擎状态",
            ));
        }
        Ok(AccountEgressResult {
            account_id: account.as_str().to_owned(),
            egress_mode: facts.egress_mode,
            proxy_id: route.proxy_id,
            route_generation: route.generation,
            config_revision: revision,
        })
    }

    async fn saved_account_egress(
        &self,
        account: &ProviderAccountId,
    ) -> Result<(Arc<dyn ProviderAdmin>, AccountAuthorizationFacts), AdminError> {
        let record = self
            .accounts
            .load_account_record(account)
            .await
            .map_err(store_error)?
            .ok_or_else(|| AdminError::not_found("请读取当前已保存的账号"))?;
        let provider = self
            .providers
            .require(&record.provider_kind)
            .map_err(|error| map_provider_error(error, "account egress"))?;
        Ok((provider, self.account_egress_facts(account).await?))
    }

    async fn account_egress_facts(
        &self,
        account: &ProviderAccountId,
    ) -> Result<AccountAuthorizationFacts, AdminError> {
        self.accounts
            .account_authorization_facts(std::slice::from_ref(account))
            .await
            .map_err(store_error)?
            .remove(account.as_str())
            .ok_or_else(|| AdminError::not_found("请读取当前账号的授权配置"))
    }
}

async fn retained_route(
    ports: &SavedAccountEgressPorts,
    account_id: &str,
) -> Result<Option<ManagedRoute>, AdminError> {
    match ports.routes.route(account_id).await {
        Ok(route) => Ok(Some(route)),
        Err(error) if error.kind() == AdminErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn validate_selection(command: &UpdateAccountEgress) -> Result<(), AdminError> {
    match command.egress_mode {
        AccountEgressMode::Inherit => Err(AdminError::invalid("请选择直连、订阅节点或自定义代理")),
        AccountEgressMode::Direct
            if command.proxy_id.is_some()
                || command.source_id.is_some()
                || command.node_id.is_some() =>
        {
            Err(AdminError::invalid("直连模式仅需账号标识"))
        }
        AccountEgressMode::CustomProxy
            if command.proxy_id.is_none()
                || command.source_id.is_some()
                || command.node_id.is_some() =>
        {
            Err(AdminError::invalid("自定义代理模式请选择已保存代理"))
        }
        AccountEgressMode::SubscriptionNode
            if command.proxy_id.is_some()
                || command.source_id.is_none()
                || command.node_id.is_none() =>
        {
            Err(AdminError::invalid("订阅模式请选择已批准来源与节点"))
        }
        _ => Ok(()),
    }
}

fn store_error(error: AdminStoreError) -> AdminError {
    map_store_error(error, "account egress")
}

fn saved_state_error(source: impl Into<gateway_core::error::ErrorSource>) -> AdminError {
    AdminError::unavailable("账号出口已保存，请读取最新账号与引擎状态").with_source(source)
}
