//! 授权启动冻结账号出口，订阅模式沿现有批准节点与专用引擎执行

use super::{
    CredentialsService,
    managed::{conflict, error, operation_id, unavailable},
};
use crate::model::{
    AdminError, MutationContext,
    account_authorization::AccountEgressMode,
    engines::{EngineFacts, EngineOwner, EngineOwnerKind},
    managed_routes::{RouteNode, RouteObservation},
    oauth_operations::{OAuthOperation, StartOAuthOperation},
};
use crate::ports::proxy::ProbeRoute;
use chrono::{Duration, Utc};
use gateway_core::{
    account::{ManagedEgressRequirement, OutboundProxy, ProviderAccountId},
    routing::ProviderKind,
};

fn selected_mode(value: &str) -> Result<AccountEgressMode, AdminError> {
    match value {
        "inherit" => Ok(AccountEgressMode::Inherit),
        "direct" => Ok(AccountEgressMode::Direct),
        "subscription_node" => Ok(AccountEgressMode::SubscriptionNode),
        "custom_proxy" => Ok(AccountEgressMode::CustomProxy),
        _ => Err(AdminError::invalid("请选择有效的账号出口模式")),
    }
}

impl CredentialsService {
    pub(super) async fn freeze_account_authorization(
        &self,
        mut request: StartOAuthOperation,
        kind: &ProviderKind,
        context: &MutationContext,
    ) -> Result<OAuthOperation, AdminError> {
        let ports = self.managed()?;
        let planned_account_id;
        let mode;
        let mut node = None;
        let mut proxy_id = String::new();
        let mut proxy_revision = None;
        let generation;
        let mut endpoint = None;
        let mut source_revision = 0;
        if let Some(account_id) = &request.account_id {
            if request.source_id.is_some()
                || request.node_id.is_some()
                || request.egress_mode.is_some()
                || request.proxy_id.is_some()
            {
                return Err(AdminError::invalid(
                    "重新授权沿用账号当前出口，请通过换出口入口修改配置",
                ));
            }
            let id = ProviderAccountId::new(account_id.clone()).map_err(|_| conflict())?;
            let account = super::super::required_credential(
                self.accounts.as_ref(),
                kind,
                &id,
                "account authorization",
            )
            .await?
            .credential;
            if !account.enabled {
                return Err(conflict());
            }
            let facts = self
                .accounts
                .account_authorization_facts(std::slice::from_ref(&id))
                .await
                .map_err(error)?
                .remove(id.as_str())
                .unwrap_or_default();
            mode = facts.egress_mode;
            generation = facts.route_generation;
            planned_account_id = id.to_string();
            if mode == AccountEgressMode::SubscriptionNode {
                let route = ports
                    .routes
                    .route(id.as_str())
                    .await
                    .map_err(error)?
                    .ok_or_else(conflict)?;
                proxy_id = route
                    .proxy_id
                    .filter(|id| Some(id) == route.account_proxy_id.as_ref())
                    .ok_or_else(conflict)?;
                let proxy = self.proxies.get(&proxy_id).await.map_err(error)?;
                if !proxy.enabled
                    || route.applying_operation_id.is_some()
                    || route.generation == 0
                    || route.generation != generation
                {
                    return Err(conflict());
                }
                let current = route.current.ok_or_else(conflict)?;
                source_revision = ports
                    .sources
                    .load(&current.source_id)
                    .await
                    .map_err(error)?
                    .summary
                    .revision;
                node = Some(current);
                proxy_revision = Some(proxy.revision.get());
                endpoint = Some(proxy.proxy.expose_url().to_owned());
            } else {
                if mode != AccountEgressMode::Inherit && generation == 0 {
                    return Err(conflict());
                }
                if let Some(id) = account.outbound_proxy_id.as_deref() {
                    let proxy = self.proxies.get(id).await.map_err(error)?;
                    if !proxy.enabled || proxy.proxy.is_managed() {
                        return Err(conflict());
                    }
                    proxy_id = id.to_owned();
                    proxy_revision = Some(proxy.revision.get());
                    endpoint = Some(proxy.proxy.expose_url().to_owned());
                } else {
                    endpoint = account
                        .effective_outbound_proxy()
                        .map(|proxy| proxy.expose_url().to_owned());
                }
                match mode {
                    AccountEgressMode::Direct
                        if endpoint.as_deref() != Some("direct://") || !proxy_id.is_empty() =>
                    {
                        return Err(conflict());
                    }
                    AccountEgressMode::CustomProxy if proxy_id.is_empty() || endpoint.is_none() => {
                        return Err(conflict());
                    }
                    _ => {}
                }
            }
        } else {
            planned_account_id = format!("acct_{}", uuid::Uuid::new_v4().simple());
            generation = 1;
            mode = selected_mode(
                request
                    .egress_mode
                    .as_deref()
                    .unwrap_or("subscription_node"),
            )?;
            match mode {
                AccountEgressMode::Inherit => {
                    return Err(AdminError::invalid(
                        "新授权请选择直连、订阅节点或自定义代理",
                    ));
                }
                AccountEgressMode::Direct => {
                    if request.source_id.is_some()
                        || request.node_id.is_some()
                        || request.proxy_id.is_some()
                    {
                        return Err(AdminError::invalid("直连模式仅需账号授权信息"));
                    }
                    endpoint = Some("direct://".into());
                }
                AccountEgressMode::CustomProxy => {
                    if request.source_id.is_some() || request.node_id.is_some() {
                        return Err(AdminError::invalid("自定义代理模式请选择已保存代理"));
                    }
                    let id = request
                        .proxy_id
                        .as_deref()
                        .ok_or_else(|| AdminError::invalid("请选择自定义代理"))?;
                    let proxy = self.proxies.get(id).await.map_err(error)?;
                    if !proxy.enabled || proxy.proxy.is_managed() || proxy.proxy.is_direct() {
                        return Err(AdminError::invalid("请选择已启用的自定义代理"));
                    }
                    proxy_id = proxy.id;
                    proxy_revision = Some(proxy.revision.get());
                    endpoint = Some(proxy.proxy.expose_url().to_owned());
                }
                AccountEgressMode::SubscriptionNode => {
                    if request.proxy_id.is_some() {
                        return Err(AdminError::invalid("订阅模式请选择已批准来源与节点"));
                    }
                    let source_id = operation_id(
                        request
                            .source_id
                            .as_deref()
                            .ok_or_else(|| AdminError::invalid("请选择已批准来源与节点"))?,
                    )?;
                    let node_id = operation_id(request.node_id.as_deref().ok_or_else(conflict)?)?;
                    request.source_id = Some(source_id.clone());
                    request.node_id = Some(node_id.clone());
                    let source = ports.sources.load(&source_id).await.map_err(error)?;
                    source_revision = source.summary.revision;
                    let selected = source
                        .nodes
                        .iter()
                        .find(|node| node.id == node_id && node.available)
                        .ok_or_else(conflict)?;
                    node = Some(RouteNode {
                        source_id,
                        node_id: selected.id.clone(),
                        version_id: selected.version_id.clone(),
                        node_name: selected.name.clone(),
                        protocol: selected.protocol.clone(),
                    });
                    proxy_id = format!(
                        "proxy_managed_{}",
                        uuid::Uuid::parse_str(&request.operation_id)
                            .map_err(|_| conflict())?
                            .simple()
                    );
                }
            }
        }
        Ok(OAuthOperation {
            request,
            owner: context.actor.clone(),
            planned_account_id,
            node,
            egress_mode: mode.as_str().into(),
            observation: None,
            source_revision,
            proxy_id,
            proxy_revision,
            route_generation: generation,
            endpoint,
            phase: "preparing".into(),
            flow_id: None,
            authorization_url: None,
            expires_at: Utc::now() + Duration::minutes(10),
            reason: None,
            receipt_confirmed: false,
        })
    }

    pub(super) async fn selected_authorization_proxy(
        &self,
        operation: &mut OAuthOperation,
        context: &MutationContext,
        phase: &str,
        observe: bool,
    ) -> Result<(Option<OutboundProxy>, Option<RouteObservation>), AdminError> {
        let ports = self.managed()?;
        ports
            .verify_engine_start(operation, &context.actor, phase)
            .await?;
        let mut observation = None;
        let proxy = if operation.egress_mode == "subscription_node" {
            ports
                .host
                .start(self.authorization_facts(operation).await?)
                .await
                .map_err(|_| unavailable())?;
            let owner = EngineOwner {
                kind: EngineOwnerKind::Account,
                id: operation.planned_account_id.clone(),
            };
            let endpoint = ports
                .host
                .endpoint(&owner.entry_id())
                .await
                .map_err(|_| unavailable())?;
            if operation
                .endpoint
                .as_deref()
                .is_some_and(|frozen| frozen != endpoint.expose_url())
            {
                return Err(conflict());
            }
            if phase == "preparing" {
                ports
                    .store
                    .endpoint(
                        &operation.request.operation_id,
                        &context.actor,
                        endpoint.expose_url(),
                    )
                    .await
                    .map_err(error)?;
                operation.endpoint = Some(endpoint.expose_url().into());
            } else if operation.endpoint.as_deref() != Some(endpoint.expose_url()) {
                return Err(conflict());
            }
            Some(endpoint)
        } else if operation.proxy_id.is_empty() {
            operation
                .endpoint
                .as_deref()
                .map(OutboundProxy::parse)
                .transpose()
                .map_err(|_| conflict())?
        } else {
            let proxy = self.proxies.get(&operation.proxy_id).await.map_err(error)?;
            if !proxy.enabled
                || Some(proxy.revision.get()) != operation.proxy_revision
                || operation.endpoint.as_deref() != Some(proxy.proxy.expose_url())
            {
                return Err(conflict());
            }
            Some(proxy.proxy)
        };
        let proxy = proxy.map(|proxy| {
            proxy
                .with_route_generation(operation.route_generation)
                .with_managed_requirement(ManagedEgressRequirement::Authorization {
                    operation_id: operation.request.operation_id.clone(),
                    account_id: operation.planned_account_id.clone(),
                })
        });
        if observe && operation.egress_mode == "subscription_node" {
            let proxy = proxy.as_ref().ok_or_else(conflict)?;
            let result = ports.probe.test(ProbeRoute::Proxy(proxy), false).await;
            if !result.success {
                return Err(AdminError::new(
                    crate::model::AdminErrorKind::BadGateway,
                    "授权预留出口验证失败",
                ));
            }
            observation = Some(RouteObservation {
                success: result.success,
                latency_ms: result.latency_ms,
                exit_ip: result.exit_ip,
                exit_ipv4: result.exit_ipv4,
                exit_ipv6: result.exit_ipv6,
            });
        }
        Ok((proxy, observation))
    }

    pub(super) async fn authorization_facts(
        &self,
        operation: &OAuthOperation,
    ) -> Result<EngineFacts, AdminError> {
        let node = operation.node.as_ref().ok_or_else(conflict)?;
        let source = self
            .managed()?
            .sources
            .load(&node.source_id)
            .await
            .map_err(error)?;
        if source.summary.revision != operation.source_revision
            || !source.nodes.iter().any(|candidate| {
                candidate.id == node.node_id
                    && candidate.available
                    && (!operation.is_new() || candidate.version_id == node.version_id)
            })
        {
            return Err(conflict());
        }
        let version = source
            .versions
            .iter()
            .find(|version| version.node_id == node.node_id && version.id == node.version_id)
            .ok_or_else(conflict)?;
        let owner = EngineOwner {
            kind: EngineOwnerKind::Account,
            id: operation.planned_account_id.clone(),
        };
        Ok(EngineFacts {
            entry_id: owner.entry_id(),
            owner,
            source_id: node.source_id.clone(),
            node_id: node.node_id.clone(),
            version_id: node.version_id.clone(),
            node_name: node.node_name.clone(),
            protocol: node.protocol.clone(),
            connection: version.connection.0.clone(),
        })
    }
}
