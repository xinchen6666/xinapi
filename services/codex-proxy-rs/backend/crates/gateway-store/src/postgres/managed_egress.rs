//! 托管发送前的实时绑定、出口代次与来源可用性核对

use std::sync::Arc;

use futures::future::BoxFuture;
use gateway_admin::{
    model::{
        engines::{EngineOwner, EngineOwnerKind},
        managed_routes::RouteNode,
    },
    ports::subscription_sources::SubscriptionStore,
};
use gateway_core::account::{
    ManagedEgressDenied, ManagedEgressRequirement, ManagedEgressState, ManagedEgressTarget,
    OutboundProxy,
};
use sqlx::{Connection, PgConnection, PgPool, Postgres, pool::PoolConnection, types::Json};

use super::PgSubscriptionStore;

#[derive(Clone)]
pub struct PgManagedEgressState {
    pool: PgPool,
    sources: Option<Arc<PgSubscriptionStore>>,
}

// 取消等待行锁的查询时，让 SQLx 关闭连接，避免连接槽一直等到服务端锁超时
struct AdmissionRead {
    connection: PoolConnection<Postgres>,
    finished: bool,
}

impl Drop for AdmissionRead {
    fn drop(&mut self) {
        if !self.finished {
            self.connection.close_on_drop();
        }
    }
}

#[derive(sqlx::FromRow)]
struct AccountFacts {
    required: bool,
    egress_mode: String,
    egress_generation: i64,
    enabled: bool,
    account_proxy_id: Option<String>,
    account_proxy_url: Option<String>,
    proxy_id: Option<String>,
    proxy_enabled: Option<bool>,
    proxy_url: Option<String>,
    proxy_generation: Option<i64>,
    route_proxy_id: Option<String>,
    route_generation: Option<i64>,
    applying: bool,
    current_node: Option<Json<RouteNode>>,
}

impl PgManagedEgressState {
    #[must_use]
    pub fn new(pool: PgPool, sources: Option<Arc<PgSubscriptionStore>>) -> Self {
        Self { pool, sources }
    }

    async fn account_facts(&self, account_id: &str) -> Result<AccountFacts, ManagedEgressDenied> {
        sqlx::query_as::<_, AccountFacts>(
            "select a.managed_egress_required as required, a.egress_mode, a.egress_generation, a.enabled,
                    a.outbound_proxy_id as account_proxy_id,
                    a.outbound_proxy_url as account_proxy_url,
                    p.id as proxy_id, p.enabled as proxy_enabled, p.proxy_url,
                    p.route_generation as proxy_generation,
                    r.proxy_id as route_proxy_id, r.generation as route_generation,
                    (r.applying_operation_id is not null) as applying, r.current_node
               from provider_accounts a
               left join outbound_proxies p on p.id=a.outbound_proxy_id
               left join managed_routes r on r.account_id=a.id
              where a.id=$1",
        )
        .bind(account_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|_| ManagedEgressDenied)?
        .ok_or(ManagedEgressDenied)
    }

    async fn source_available(
        &self,
        target: &ManagedEgressTarget,
    ) -> Result<(), ManagedEgressDenied> {
        let available = self
            .sources
            .as_ref()
            .ok_or(ManagedEgressDenied)?
            .node_available(&target.source_id, &target.node_id, &target.version_id)
            .await
            .map_err(|_| ManagedEgressDenied)?;
        if available {
            Ok(())
        } else {
            Err(ManagedEgressDenied)
        }
    }

    fn authorize_explicit(
        account_id: &str,
        facts: &AccountFacts,
        proxy: &OutboundProxy,
    ) -> Result<(), ManagedEgressDenied> {
        proxy.ensure_sendable()?;
        let Some(ManagedEgressRequirement::Account {
            account_id: owner,
            proxy_id,
            generation,
        }) = proxy.managed_requirement()
        else {
            return Err(ManagedEgressDenied);
        };
        if owner != account_id
            || !facts.enabled
            || facts.required
            || facts.applying
            || *generation == 0
            || proxy.route_generation() != *generation
            || u64::try_from(facts.egress_generation).ok() != Some(*generation)
        {
            return Err(ManagedEgressDenied);
        }
        match facts.egress_mode.as_str() {
            "direct"
                if proxy.is_direct()
                    && proxy_id.is_empty()
                    && facts.account_proxy_id.is_none()
                    && facts.proxy_id.is_none()
                    && facts.account_proxy_url.as_deref() == Some("direct://") =>
            {
                Ok(())
            }
            "custom_proxy"
                if !proxy.is_direct()
                    && !proxy_id.is_empty()
                    && facts.proxy_enabled == Some(true)
                    && facts.proxy_generation == Some(0)
                    && facts.account_proxy_id.as_deref() == Some(proxy_id)
                    && facts.proxy_id.as_deref() == Some(proxy_id)
                    && facts.account_proxy_url.as_deref() == Some(proxy.expose_url())
                    && facts.proxy_url.as_deref() == Some(proxy.expose_url()) =>
            {
                Ok(())
            }
            _ => Err(ManagedEgressDenied),
        }
    }

    async fn authorize_persisted(
        &self,
        account_id: &str,
        facts: AccountFacts,
        proxy: Option<&OutboundProxy>,
    ) -> Result<Option<ManagedEgressTarget>, ManagedEgressDenied> {
        if matches!(facts.egress_mode.as_str(), "direct" | "custom_proxy") {
            Self::authorize_explicit(account_id, &facts, proxy.ok_or(ManagedEgressDenied)?)?;
            return Ok(None);
        }
        if !facts.required && facts.egress_mode == "inherit" {
            return Ok(None);
        }
        self.authorize_bound(account_id, facts, proxy.ok_or(ManagedEgressDenied)?)
            .await
            .map(Some)
    }

    async fn authorize_operation_selection(
        &self,
        operation_id: &str,
        account_id: &str,
        proxy: &OutboundProxy,
    ) -> Result<Option<ManagedEgressTarget>, ManagedEgressDenied> {
        proxy.ensure_sendable()?;
        let operation_id = uuid::Uuid::parse_str(operation_id).map_err(|_| ManagedEgressDenied)?;
        let mut read = AdmissionRead {
            connection: self.pool.acquire().await.map_err(|_| ManagedEgressDenied)?,
            finished: false,
        };
        let result = self
            .read_operation_selection(&mut read.connection, operation_id, account_id, proxy)
            .await;
        read.finished = true;
        result
    }

    async fn read_operation_selection(
        &self,
        conn: &mut PgConnection,
        operation_id: uuid::Uuid,
        account_id: &str,
        proxy: &OutboundProxy,
    ) -> Result<Option<ManagedEgressTarget>, ManagedEgressDenied> {
        let mut tx = conn.begin().await.map_err(|_| ManagedEgressDenied)?;
        let row: super::oauth_operations::OperationRow =
            sqlx::query_as("select * from managed_oauth_operations where operation_id=$1")
                .bind(operation_id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| ManagedEgressDenied)?
                .ok_or(ManagedEgressDenied)?;
        if row.planned_account_id != account_id
            || !matches!(row.phase.as_str(), "preparing" | "pending" | "completing")
            || row.endpoint_url.as_deref() != Some(proxy.expose_url())
            || u64::try_from(row.route_generation).ok() != Some(proxy.route_generation())
        {
            return Err(ManagedEgressDenied);
        }
        let frozen = super::oauth_operations::validate_frozen(&mut tx, &row)
            .await
            .map_err(|_| ManagedEgressDenied)?;
        match row.egress_mode.as_str() {
            "direct" if proxy.is_direct() && row.route_generation > 0 => return Ok(None),
            "custom_proxy" if !proxy.is_direct() && row.route_generation > 0 => return Ok(None),
            "inherit" if row.node.is_none() => return Ok(None),
            "subscription_node" | "inherit" => {}
            _ => return Err(ManagedEgressDenied),
        }
        let node = row.node.ok_or(ManagedEgressDenied)?;
        let owner = EngineOwner {
            kind: EngineOwnerKind::Account,
            id: row.planned_account_id,
        }
        .normalize()
        .map_err(|_| ManagedEgressDenied)?;
        let target = ManagedEgressTarget {
            entry_id: owner.entry_id(),
            source_id: node.source_id.clone(),
            node_id: node.node_id.clone(),
            version_id: node.version_id.clone(),
        };
        let available = self
            .sources
            .as_ref()
            .ok_or(ManagedEgressDenied)?
            .frozen_node_available(&mut tx, frozen.ok_or(ManagedEgressDenied)?, &target)
            .await
            .map_err(|_| ManagedEgressDenied)?;
        if !available {
            return Err(ManagedEgressDenied);
        }
        tx.commit().await.map_err(|_| ManagedEgressDenied)?;
        Ok(Some(target))
    }

    async fn authorize_bound(
        &self,
        account_id: &str,
        facts: AccountFacts,
        proxy: &OutboundProxy,
    ) -> Result<ManagedEgressTarget, ManagedEgressDenied> {
        proxy.ensure_sendable()?;
        let Some(ManagedEgressRequirement::Account {
            account_id: owner,
            proxy_id,
            generation,
        }) = proxy.managed_requirement()
        else {
            return Err(ManagedEgressDenied);
        };
        if owner != account_id
            || !matches!(facts.egress_mode.as_str(), "inherit" | "subscription_node")
            || (facts.egress_mode == "subscription_node"
                && u64::try_from(facts.egress_generation).ok() != Some(*generation))
            || !facts.required
            || !facts.enabled
            || facts.applying
            || facts.proxy_enabled != Some(true)
            || facts.account_proxy_id.as_deref() != Some(proxy_id)
            || facts.proxy_id.as_deref() != Some(proxy_id)
            || facts.route_proxy_id.as_deref() != Some(proxy_id)
            || facts.proxy_url.as_deref() != Some(proxy.expose_url())
            || facts.account_proxy_url.as_deref() != Some(proxy.expose_url())
            || *generation == 0
            || proxy.route_generation() != *generation
            || facts
                .proxy_generation
                .and_then(|value| u64::try_from(value).ok())
                != Some(*generation)
            || facts
                .route_generation
                .and_then(|value| u64::try_from(value).ok())
                != Some(*generation)
        {
            return Err(ManagedEgressDenied);
        }
        let node = facts.current_node.ok_or(ManagedEgressDenied)?.0;
        let owner = EngineOwner {
            kind: EngineOwnerKind::Account,
            id: account_id.to_owned(),
        }
        .normalize()
        .map_err(|_| ManagedEgressDenied)?;
        let target = ManagedEgressTarget {
            entry_id: owner.entry_id(),
            source_id: node.source_id,
            node_id: node.node_id,
            version_id: node.version_id,
        };
        self.source_available(&target).await?;
        Ok(target)
    }
}

impl ManagedEgressState for PgManagedEgressState {
    fn authorize_account<'a>(
        &'a self,
        account_id: &'a str,
        proxy: Option<&'a OutboundProxy>,
    ) -> BoxFuture<'a, Result<Option<ManagedEgressTarget>, ManagedEgressDenied>> {
        Box::pin(async move {
            if let Some(proxy) = proxy
                && let Some(ManagedEgressRequirement::Authorization {
                    account_id: owner, ..
                }) = proxy.managed_requirement()
            {
                if owner != account_id {
                    return Err(ManagedEgressDenied);
                }
                return self.authorize_selection(proxy).await;
            }
            let facts = self.account_facts(account_id).await?;
            self.authorize_persisted(account_id, facts, proxy).await
        })
    }

    fn authorize_selection<'a>(
        &'a self,
        proxy: &'a OutboundProxy,
    ) -> BoxFuture<'a, Result<Option<ManagedEgressTarget>, ManagedEgressDenied>> {
        Box::pin(async move {
            match proxy.managed_requirement() {
                Some(ManagedEgressRequirement::Authorization {
                    operation_id,
                    account_id,
                }) => {
                    self.authorize_operation_selection(operation_id, account_id, proxy)
                        .await
                }
                Some(ManagedEgressRequirement::Account { account_id, .. }) => {
                    let facts = self.account_facts(account_id).await?;
                    self.authorize_persisted(account_id, facts, Some(proxy))
                        .await
                }
                Some(ManagedEgressRequirement::Reservation { .. }) => {
                    self.authorize(proxy).await.map(Some)
                }
                _ => Err(ManagedEgressDenied),
            }
        })
    }

    fn authorize<'a>(
        &'a self,
        proxy: &'a OutboundProxy,
    ) -> BoxFuture<'a, Result<ManagedEgressTarget, ManagedEgressDenied>> {
        Box::pin(async move {
            proxy.ensure_sendable()?;
            match proxy.managed_requirement() {
                Some(ManagedEgressRequirement::Authorization {
                    operation_id,
                    account_id,
                }) => self
                    .authorize_operation_selection(operation_id, account_id, proxy)
                    .await?
                    .ok_or(ManagedEgressDenied),
                Some(ManagedEgressRequirement::Account { account_id, .. }) => {
                    let facts = self.account_facts(account_id).await?;
                    self.authorize_bound(account_id, facts, proxy).await
                }
                Some(ManagedEgressRequirement::Reservation {
                    entry_id,
                    source_id,
                    node_id,
                    version_id,
                }) => {
                    let id = entry_id
                        .strip_prefix("reservation-")
                        .ok_or(ManagedEgressDenied)?;
                    let owner = EngineOwner {
                        kind: EngineOwnerKind::Reservation,
                        id: id.to_owned(),
                    }
                    .normalize()
                    .map_err(|_| ManagedEgressDenied)?;
                    if owner.entry_id() != *entry_id {
                        return Err(ManagedEgressDenied);
                    }
                    let target = ManagedEgressTarget {
                        entry_id: entry_id.clone(),
                        source_id: source_id.clone(),
                        node_id: node_id.clone(),
                        version_id: version_id.clone(),
                    };
                    self.source_available(&target).await?;
                    Ok(target)
                }
                _ => Err(ManagedEgressDenied),
            }
        })
    }
}
