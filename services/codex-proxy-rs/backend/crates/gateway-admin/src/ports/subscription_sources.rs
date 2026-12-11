//! 订阅来源的窄持久化合同与原子版本检查

use crate::{
    model::{
        MutationContext,
        subscription_sources::{SourceDocument, SourceSummary},
    },
    ports::store::AdminStoreResult,
};
use async_trait::async_trait;

#[async_trait]
pub trait SubscriptionStore: Send + Sync {
    async fn list(&self) -> AdminStoreResult<Vec<SourceSummary>>;
    async fn load(&self, id: &str) -> AdminStoreResult<SourceDocument>;
    /// 逐次核对来源当前事实，历史版本归属与节点可用性共同决定发送资格
    async fn node_available(
        &self,
        source_id: &str,
        node_id: &str,
        version_id: &str,
    ) -> AdminStoreResult<bool>;
    /// expected=None 创建，Some 只接受数据库当前来源版本，整个文档在同一事务替换
    async fn save(
        &self,
        document: SourceDocument,
        expected: Option<u64>,
        operation: &'static str,
        context: &MutationContext,
    ) -> AdminStoreResult<()>;
}
