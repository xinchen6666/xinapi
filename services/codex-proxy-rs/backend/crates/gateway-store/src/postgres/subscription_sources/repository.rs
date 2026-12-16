//! 订阅来源的 PostgreSQL 读写、历史约束与配置审计事务

use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    path::PathBuf,
    sync::Arc,
};

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use futures::TryStreamExt;
use gateway_admin::{
    model::{
        MutationContext,
        audit::MutationAuditOperation,
        subscription_sources::{SourceDocument, SourceSummary},
    },
    ports::{
        store::{AdminStoreError, AdminStoreErrorKind, AdminStoreResult},
        subscription_sources::SubscriptionStore,
    },
};
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use tokio::sync::{Mutex, RwLock};
use uuid::Uuid;

use super::super::{append_admin_audit_event_in_transaction, bump_config_revision_in_transaction};
use super::encryption::{DocumentEncryption, invalid};
use crate::{
    ConflictKind, StoreError, StoreResult, admin_store_error, mutation_audit, postgres_unavailable,
};

const ENTITY: &str = "subscription source";
const MAX_SOURCES: i64 = 128;
// 按约 8 GiB 主机预算，准入投影占用约 0.8%，保留余量供请求与 Provider 状态使用
const MAX_ADMISSION_CACHE_BYTES: usize = 64 * 1024 * 1024;
const ADMISSION_LOAD_SHARDS: usize = 16;

struct AdmissionProjection {
    source_id: String,
    nodes: BTreeMap<String, BTreeSet<String>>,
    estimated_bytes: usize,
}

impl AdmissionProjection {
    fn from_document(document: &SourceDocument) -> Self {
        let mut nodes = BTreeMap::<String, BTreeSet<String>>::new();
        // 撤回节点的历史保留在认证文档中，准入投影只索引当前可用节点
        for node in document.nodes.iter().filter(|node| node.available) {
            nodes.entry(node.id.clone()).or_default();
        }
        for version in &document.versions {
            if let Some(versions) = nodes.get_mut(&version.node_id) {
                versions.insert(version.id.clone());
            }
        }
        let estimated_bytes = nodes.iter().fold(0usize, |total, (node_id, versions)| {
            total
                .saturating_add(128)
                .saturating_add(node_id.len())
                .saturating_add(versions.iter().fold(0usize, |bytes, version_id| {
                    bytes.saturating_add(128).saturating_add(version_id.len())
                }))
        });
        Self {
            source_id: document.summary.id.clone(),
            nodes,
            estimated_bytes,
        }
    }

    fn allows(&self, source_id: &str, node_id: &str, version_id: &str) -> bool {
        self.source_id == source_id
            && self
                .nodes
                .get(node_id)
                .is_some_and(|versions| versions.contains(version_id))
    }
}

#[derive(PartialEq, Eq, sqlx::FromRow)]
pub(in crate::postgres) struct SourceIdentity {
    id: Uuid,
    pub(in crate::postgres) revision: i64,
    transaction_id: String,
    tuple_id: String,
}

struct CachedAdmissionProjection {
    identity: SourceIdentity,
    projection: Arc<AdmissionProjection>,
    estimated_bytes: usize,
}

#[derive(Default)]
struct AdmissionProjectionCache {
    entries: BTreeMap<Uuid, CachedAdmissionProjection>,
    insertion_order: VecDeque<Uuid>,
    estimated_bytes: usize,
}

impl AdmissionProjectionCache {
    fn get(&self, id: Uuid, identity: &SourceIdentity) -> Option<Arc<AdmissionProjection>> {
        self.entries
            .get(&id)
            .filter(|entry| entry.identity == *identity)
            .map(|entry| Arc::clone(&entry.projection))
    }

    fn insert(
        &mut self,
        id: Uuid,
        identity: SourceIdentity,
        projection: Arc<AdmissionProjection>,
    ) -> Vec<CachedAdmissionProjection> {
        let mut retired = Vec::new();
        let estimated_bytes = projection.estimated_bytes;
        if let Some(previous) = self.entries.remove(&id) {
            self.estimated_bytes = self
                .estimated_bytes
                .saturating_sub(previous.estimated_bytes);
            self.insertion_order.retain(|source_id| *source_id != id);
            retired.push(previous);
        }
        if estimated_bytes > MAX_ADMISSION_CACHE_BYTES {
            return retired;
        }
        while self.estimated_bytes.saturating_add(estimated_bytes) > MAX_ADMISSION_CACHE_BYTES
            || self.entries.len() >= MAX_SOURCES as usize
        {
            let Some(oldest) = self.insertion_order.pop_front() else {
                break;
            };
            if let Some(previous) = self.entries.remove(&oldest) {
                self.estimated_bytes = self
                    .estimated_bytes
                    .saturating_sub(previous.estimated_bytes);
                retired.push(previous);
            }
        }
        self.estimated_bytes = self.estimated_bytes.saturating_add(estimated_bytes);
        self.insertion_order.push_back(id);
        self.entries.insert(
            id,
            CachedAdmissionProjection {
                identity,
                projection,
                estimated_bytes,
            },
        );
        retired
    }
}

pub struct PgSubscriptionStore {
    pool: PgPool,
    encryption: DocumentEncryption,
    admission_cache: RwLock<AdmissionProjectionCache>,
    admission_loads: [Mutex<()>; ADMISSION_LOAD_SHARDS],
}

impl PgSubscriptionStore {
    pub fn new(pool: PgPool, key_path: impl Into<PathBuf>) -> StoreResult<Self> {
        let key_path = key_path.into();
        if key_path.as_os_str().is_empty() {
            return Err(invalid("订阅来源密钥路径需要配置"));
        }
        Ok(Self {
            pool,
            encryption: DocumentEncryption::new(key_path),
            admission_cache: RwLock::new(AdmissionProjectionCache::default()),
            admission_loads: std::array::from_fn(|_| Mutex::new(())),
        })
    }

    async fn source_identity(conn: &mut PgConnection, id: Uuid) -> StoreResult<SourceIdentity> {
        // 物理行身份同时覆盖同 revision 的文档修复与替换
        sqlx::query_as::<_, SourceIdentity>(
            "select id, revision, xmin::text as transaction_id, ctid::text as tuple_id from subscription_sources where id=$1",
        )
        .bind(id)
        .fetch_optional(conn)
        .await
        .map_err(|source| postgres_unavailable("read subscription source identity", source))?
        .ok_or_else(|| StoreError::NotFound {
            entity: ENTITY,
            id: id.to_string(),
            source: None,
        })
    }

    async fn source_row(&self, id: Uuid, missing_id: &str) -> StoreResult<SourceRow> {
        sqlx::query_as::<_, SourceRow>(
            "select id, revision, name, document, updated_at from subscription_sources where id=$1",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|source| postgres_unavailable("load subscription source", source))?
        .ok_or_else(|| StoreError::NotFound {
            entity: ENTITY,
            id: missing_id.to_owned(),
            source: None,
        })
    }

    async fn admission_source_row(
        conn: &mut PgConnection,
        id: Uuid,
    ) -> StoreResult<AdmissionSourceRow> {
        sqlx::query_as::<_, AdmissionSourceRow>(
            "select id, revision, name, document, updated_at, xmin::text as transaction_id, ctid::text as tuple_id from subscription_sources where id=$1",
        )
        .bind(id)
        .fetch_optional(conn)
        .await
        .map_err(|source| postgres_unavailable("load subscription source admission facts", source))?
        .ok_or_else(|| StoreError::NotFound {
            entity: ENTITY,
            id: id.to_string(),
            source: None,
        })
    }

    async fn admission_projection(
        &self,
        source_id: Uuid,
        frozen: Option<(&mut PgConnection, SourceIdentity)>,
    ) -> StoreResult<Arc<AdmissionProjection>> {
        let shard = usize::from(source_id.as_bytes()[0]) % ADMISSION_LOAD_SHARDS;
        let lock = &self.admission_loads[shard];
        // 两条路径均先取得连接再进入分片锁，避免持锁期间排队借用连接
        let (load, row) = if let Some((conn, identity)) = frozen {
            // 授权事务持有来源行共享锁，等待期间可以复用已校验的行身份
            if let Some(projection) = self.admission_cache.read().await.get(source_id, &identity) {
                return Ok(projection);
            }
            let load = lock.lock().await;
            if let Some(projection) = self.admission_cache.read().await.get(source_id, &identity) {
                return Ok(projection);
            }
            (load, Self::admission_source_row(conn, source_id).await?)
        } else {
            loop {
                let mut conn = self.pool.acquire().await.map_err(|source| {
                    postgres_unavailable("acquire subscription admission connection", source)
                })?;
                let identity = Self::source_identity(&mut conn, source_id).await?;
                // 缓存检查与尝试占用分片之间保留读锁，防止其他请求刚好发布同一条目
                let try_load = {
                    let cache = self.admission_cache.read().await;
                    if let Some(projection) = cache.get(source_id, &identity) {
                        return Ok(projection);
                    }
                    lock.try_lock()
                };
                let Ok(load) = try_load else {
                    // 普通读取在等待同一分片时归还连接，唤醒后按当前行重新判断
                    drop(conn);
                    drop(lock.lock().await);
                    continue;
                };
                break (
                    load,
                    Self::admission_source_row(&mut conn, source_id).await?,
                );
            }
        };
        let document = self.decode(row.source).await?;
        let projection = Arc::new(AdmissionProjection::from_document(&document));
        let retired = self.admission_cache.write().await.insert(
            source_id,
            row.identity,
            Arc::clone(&projection),
        );
        // 发布后释放分片锁，完整文档与旧投影的析构在缓存锁外完成
        drop(load);
        drop(retired);
        Ok(projection)
    }

    pub(in crate::postgres) async fn frozen_node_available(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        identity: SourceIdentity,
        target: &gateway_core::account::ManagedEgressTarget,
    ) -> StoreResult<bool> {
        let projection = self
            .admission_projection(identity.id, Some((tx, identity)))
            .await?;
        Ok(projection.allows(&target.source_id, &target.node_id, &target.version_id))
    }

    async fn decode(&self, row: SourceRow) -> StoreResult<SourceDocument> {
        let document = self.encryption.decrypt(row.id, &row.document).await?;
        if Uuid::parse_str(&document.summary.id).ok() != Some(row.id)
            || i64::try_from(document.summary.revision).ok() != Some(row.revision)
            || document.summary.name != row.name
            || document.summary.updated_at.timestamp_micros() != row.updated_at.timestamp_micros()
        {
            return Err(invalid("订阅来源文档与数据库元数据校验失败"));
        }
        Ok(document)
    }

    async fn save_document(
        &self,
        mut document: SourceDocument,
        expected: Option<u64>,
        operation: &'static str,
        context: &MutationContext,
    ) -> StoreResult<()> {
        // 文档和索引共用 PostgreSQL 微秒精度，确保认证文档与列值一致
        document.summary.updated_at =
            DateTime::from_timestamp_micros(document.summary.updated_at.timestamp_micros())
                .ok_or_else(|| invalid("订阅来源更新时间超出数据库范围"))?;
        let id = source_id(&document.summary.id)?;
        let (audit_operation, changes_config) = operation_kind(operation)?;
        if (expected.is_none())
            != (audit_operation == MutationAuditOperation::SubscriptionSourceCreate)
        {
            return Err(invalid("订阅来源操作需要匹配创建或更新版本"));
        }
        let revision = expected
            .unwrap_or(0)
            .checked_add(1)
            .filter(|next| *next == document.summary.revision)
            .and_then(|next| i64::try_from(next).ok())
            .ok_or_else(|| invalid("订阅来源文档版本需要等于预期版本加一"))?;
        // 已有来源时密钥属于既有部署；创建新来源也只接受原密钥
        let create_key = if expected.is_none() {
            let existing = sqlx::query_as::<_, SourceRow>(
                "select id, revision, name, document, updated_at from subscription_sources order by id limit 1",
            )
            .fetch_optional(&self.pool)
            .await
            .map_err(|source| postgres_unavailable("inspect subscription key ownership", source))?;
            if let Some(existing) = existing {
                self.decode(existing).await?;
                false
            } else {
                true
            }
        } else {
            false
        };
        let encrypted = self.encryption.encrypt(id, &document, create_key).await?;
        let mut transaction = self
            .pool
            .begin()
            .await
            .map_err(|source| postgres_unavailable("begin subscription mutation", source))?;
        let result = self
            .save_in_transaction(
                &mut transaction,
                id,
                &document,
                &encrypted,
                expected,
                revision,
                audit_operation,
                changes_config,
                context,
            )
            .await;
        match result {
            Ok(()) => transaction
                .commit()
                .await
                .map_err(|source| postgres_unavailable("commit subscription mutation", source)),
            Err(error) => match transaction.rollback().await {
                Ok(()) => Err(error),
                Err(cleanup) => Err(error.with_cleanup(cleanup)),
            },
        }
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "来源 CAS、配置修订与审计共同持有同一事务上下文"
    )]
    async fn save_in_transaction(
        &self,
        transaction: &mut Transaction<'_, Postgres>,
        id: Uuid,
        document: &SourceDocument,
        encrypted: &[u8],
        expected: Option<u64>,
        revision: i64,
        operation: MutationAuditOperation,
        changes_config: bool,
        context: &MutationContext,
    ) -> StoreResult<()> {
        // 配置行先于来源行加锁，创建数量和运行配置变更沿用统一事务顺序
        if changes_config {
            sqlx::query_scalar::<_, i64>(
                "select config_revision from runtime_settings where id = 1 for update",
            )
            .fetch_optional(&mut **transaction)
            .await
            .map_err(|source| postgres_unavailable("lock subscription config revision", source))?
            .ok_or_else(|| StoreError::NotFound {
                entity: "runtime settings",
                id: "1".to_owned(),
                source: None,
            })?;
        }
        let previous = sqlx::query_as::<_, SourceRow>("select id, revision, name, document, updated_at from subscription_sources where id = $1 for update")
            .bind(id).fetch_optional(&mut **transaction).await
            .map_err(|source| postgres_unavailable("lock subscription source", source))?;
        match (expected, previous) {
            (None, None) => {
                let count =
                    sqlx::query_scalar::<_, i64>("select count(*) from subscription_sources")
                        .fetch_one(&mut **transaction)
                        .await
                        .map_err(|source| {
                            postgres_unavailable("count subscription sources", source)
                        })?;
                if count >= MAX_SOURCES {
                    return Err(invalid("订阅来源数量上限为 128 项"));
                }
                validate_histories(None, document)?;
                sqlx::query("insert into subscription_sources (id, revision, name, document, updated_at) values ($1, $2, $3, $4, $5)")
                    .bind(id).bind(revision).bind(&document.summary.name).bind(encrypted).bind(document.summary.updated_at)
                    .execute(&mut **transaction).await
                    .map_err(|source| postgres_unavailable("create subscription source", source))?;
            }
            (Some(expected), Some(previous))
                if u64::try_from(previous.revision).ok() == Some(expected) =>
            {
                let previous = self.decode(previous).await?;
                validate_histories(Some(&previous), document)?;
                let changed = sqlx::query("update subscription_sources set revision = $2, name = $3, document = $4, updated_at = $5 where id = $1 and revision = $6")
                    .bind(id).bind(revision).bind(&document.summary.name).bind(encrypted).bind(document.summary.updated_at)
                    .bind(i64::try_from(expected).map_err(|_| invalid("订阅来源版本超出数据库范围"))?)
                    .execute(&mut **transaction).await
                    .map_err(|source| postgres_unavailable("update subscription source", source))?;
                if changed.rows_affected() != 1 {
                    return Err(stale(id));
                }
            }
            _ => return Err(stale(id)),
        }
        let config_revision = if changes_config {
            Some(bump_config_revision_in_transaction(transaction).await?)
        } else {
            None
        };
        append_admin_audit_event_in_transaction(
            transaction,
            mutation_audit(
                context,
                operation,
                &id.to_string(),
                vec!["document".to_owned(), "revision".to_owned()],
            ),
            config_revision,
        )
        .await
    }
}

#[async_trait]
impl SubscriptionStore for PgSubscriptionStore {
    async fn list(&self) -> AdminStoreResult<Vec<SourceSummary>> {
        let mut rows = sqlx::query_as::<_, SourceRow>("select id, revision, name, document, updated_at from subscription_sources order by name, id")
            .fetch(&self.pool);
        let mut summaries = Vec::new();
        while let Some(row) = rows.try_next().await.map_err(|source| {
            store_error(postgres_unavailable("list subscription sources", source))
        })? {
            summaries.push(self.decode(row).await.map_err(store_error)?.summary);
        }
        Ok(summaries)
    }

    async fn load(&self, id: &str) -> AdminStoreResult<SourceDocument> {
        let uuid = source_id(id).map_err(store_error)?;
        let row = self.source_row(uuid, id).await.map_err(store_error)?;
        self.decode(row).await.map_err(store_error)
    }

    async fn node_available(
        &self,
        source_id_value: &str,
        node_id: &str,
        version_id: &str,
    ) -> AdminStoreResult<bool> {
        let source_uuid = source_id(source_id_value).map_err(store_error)?;
        let projection = self
            .admission_projection(source_uuid, None)
            .await
            .map_err(store_error)?;
        Ok(projection.allows(source_id_value, node_id, version_id))
    }

    async fn save(
        &self,
        document: SourceDocument,
        expected: Option<u64>,
        operation: &'static str,
        context: &MutationContext,
    ) -> AdminStoreResult<()> {
        self.save_document(document, expected, operation, context)
            .await
            .map_err(store_error)
    }
}

#[derive(sqlx::FromRow)]
struct SourceRow {
    id: Uuid,
    revision: i64,
    name: String,
    document: Vec<u8>,
    updated_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct AdmissionSourceRow {
    #[sqlx(flatten)]
    source: SourceRow,
    #[sqlx(flatten)]
    identity: SourceIdentity,
}

fn validate_histories(
    previous: Option<&SourceDocument>,
    document: &SourceDocument,
) -> StoreResult<()> {
    let mut versions = BTreeMap::new();
    for version in &document.versions {
        if versions.insert(&version.id, version).is_some() {
            return Err(invalid("订阅来源连接版本 ID 需要唯一"));
        }
    }
    let mut approved_sets = BTreeMap::new();
    for approved in &document.approved_sets {
        if approved_sets.insert(&approved.id, approved).is_some() {
            return Err(invalid("订阅来源批准集合 ID 需要唯一"));
        }
    }
    if let Some(previous) = previous {
        if previous
            .versions
            .iter()
            .any(|version| versions.get(&version.id).copied() != Some(version))
        {
            return Err(invalid("订阅来源历史连接版本需要完整保留原值"));
        }
        if previous
            .approved_sets
            .iter()
            .any(|approved| approved_sets.get(&approved.id).copied() != Some(approved))
        {
            return Err(invalid("订阅来源历史批准集合需要完整保留原值"));
        }
    }
    Ok(())
}

fn operation_kind(operation: &str) -> StoreResult<(MutationAuditOperation, bool)> {
    Ok(match operation {
        "create" => (MutationAuditOperation::SubscriptionSourceCreate, true),
        "update" => (MutationAuditOperation::SubscriptionSourceUpdate, true),
        "review" => (MutationAuditOperation::SubscriptionSourceReview, false),
        "approve" => (MutationAuditOperation::SubscriptionSourceApprove, true),
        "refresh_failed" => (
            MutationAuditOperation::SubscriptionSourceRefreshFailed,
            false,
        ),
        _ => return Err(invalid("订阅来源操作类型需要使用约定值")),
    })
}

fn source_id(id: &str) -> StoreResult<Uuid> {
    Uuid::parse_str(id).map_err(|_| invalid("订阅来源 ID 需要使用 UUID"))
}

fn stale(id: Uuid) -> StoreError {
    StoreError::Conflict {
        entity: ENTITY,
        id: id.to_string(),
        kind: ConflictKind::StaleRevision,
        source: None,
    }
}

fn store_error(error: StoreError) -> AdminStoreError {
    if let StoreError::InvalidData { message, .. } = &error {
        AdminStoreError::new(AdminStoreErrorKind::Invalid, ENTITY, message.clone())
            .with_source(error)
    } else {
        admin_store_error(ENTITY, error)
    }
}
