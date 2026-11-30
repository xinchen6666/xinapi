//! 授权操作的持久领取、冻结条件与只读完成事实

use super::store::AdminStoreResult;
use crate::model::{
    MutationActor, MutationContext, oauth_operations::OAuthOperation,
    provider_credentials::AuthorizationStarted,
};
use chrono::{DateTime, Utc};

pub struct OAuthEngineReservation {
    pub operation_id: String,
    pub account_id: String,
    pub expires_at: DateTime<Utc>,
    pub reclaimable: bool,
}
use async_trait::async_trait;

#[async_trait]
pub trait OAuthOperationStore: Send + Sync {
    async fn owns_flow(&self, flow_id: &str) -> AdminStoreResult<bool>;
    async fn begin(&self, operation: OAuthOperation) -> AdminStoreResult<(OAuthOperation, bool)>;
    async fn get(
        &self,
        operation_id: &str,
        owner: &MutationActor,
    ) -> AdminStoreResult<Option<OAuthOperation>>;
    async fn endpoint(
        &self,
        operation_id: &str,
        owner: &MutationActor,
        endpoint: &str,
    ) -> AdminStoreResult<()>;
    async fn ready(
        &self,
        operation_id: &str,
        owner: &MutationActor,
        started: AuthorizationStarted,
        observation: crate::model::managed_routes::RouteObservation,
    ) -> AdminStoreResult<OAuthOperation>;
    /// 显式直连与自定义代理沿同一冻结提交边界，订阅保留节点观测
    async fn ready_selected(
        &self,
        operation_id: &str,
        owner: &MutationActor,
        started: AuthorizationStarted,
        observation: Option<crate::model::managed_routes::RouteObservation>,
    ) -> AdminStoreResult<OAuthOperation> {
        match observation {
            Some(observation) => self.ready(operation_id, owner, started, observation).await,
            None => Err(super::store::AdminStoreError::new(
                super::store::AdminStoreErrorKind::Unavailable,
                "oauth operation",
                "显式出口授权存储服务暂缺",
            )),
        }
    }

    async fn claim(
        &self,
        operation_id: &str,
        owner: &MutationActor,
    ) -> AdminStoreResult<Option<OAuthOperation>>;
    async fn fail(
        &self,
        operation_id: &str,
        owner: &MutationActor,
        reason: &str,
    ) -> AdminStoreResult<()>;
    async fn cancel(
        &self,
        operation_id: &str,
        owner: &MutationActor,
    ) -> AdminStoreResult<OAuthOperation>;
    async fn engine_reservations(
        &self,
        account_ids: &[String],
    ) -> AdminStoreResult<Vec<OAuthEngineReservation>>;
    async fn cancel_expired_reservation(
        &self,
        operation_id: &str,
        context: &MutationContext,
    ) -> AdminStoreResult<OAuthOperation>;
    async fn reclaimable(
        &self,
        operation_id: &str,
        owner: &MutationActor,
    ) -> AdminStoreResult<bool>;
}
