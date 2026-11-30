//! 登录秘密采用账号绑定的 AES-256-GCM 信封，出口配置沿账号与审计共享提交边界

use std::{
    collections::BTreeMap,
    fs::{File, OpenOptions},
    io::{Read, Write},
    path::Path,
};

use futures::future::BoxFuture;
use gateway_admin::{
    model::{
        MutationContext,
        account_authorization::{
            AccountAuthorizationFacts, AccountEgressMode, AccountEgressResult,
            PreparedAccountEgress,
        },
        audit::MutationAuditOperation,
        proxies::AccountProxySelection,
    },
    ports::store::{AdminStoreError, AdminStoreErrorKind, AdminStoreResult},
};
use gateway_core::account::{
    AccountLoginCredentials, AccountLoginError, LoginCredentialStore, ProviderAccountId,
};
use ring::{
    aead::{self, Aad, LessSafeKey, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use secrecy::{ExposeSecret, ExposeSecretMut, SecretBox, SecretString};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

const ENTITY: &str = "account authorization";
const HEADER: &[u8] = b"CPRLC\x01";
const PURPOSE: &[u8] = b"xinapi:provider-account:login-credentials:v1\0";
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;
const KEY_LEN: usize = 32;

/// Core 读取端口与 Admin 提交端口共享同一部署密钥及认证信封实现
pub struct PgLoginCredentialStore {
    pool: PgPool,
    key: LessSafeKey,
}

#[derive(Serialize)]
struct CredentialInput<'a> {
    email: &'a str,
    login_secret: &'a str,
    totp_secret: Option<&'a str>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StoredCredentials {
    email: String,
    login_secret: SecretString,
    totp_secret: Option<SecretString>,
}

impl PgLoginCredentialStore {
    /// 有已存秘密时采用现有密钥，启动认证同时确认部署密钥与数据库材料相配
    pub async fn from_path(pool: PgPool, path: &Path) -> AdminStoreResult<Self> {
        let existing: Option<(String, Vec<u8>)> = sqlx::query_as(
            "select account_id, encrypted_credentials from provider_account_login_credentials order by account_id limit 1",
        )
        .fetch_optional(&pool)
        .await
        .map_err(|source| unavailable("load stored login credential presence").with_source(source))?;
        let key_path = path.to_owned();
        let create = existing.is_none();
        let key = tokio::task::spawn_blocking(move || load_or_create_key(&key_path, create))
            .await
            .map_err(|source| unavailable("load login deployment key").with_source(source))??;
        let store = Self { pool, key };
        if let Some((account_id, envelope)) = existing {
            store.decrypt(&account_id, &envelope)?;
        }
        Ok(store)
    }

    fn encrypt(
        &self,
        account_id: &str,
        credentials: &AccountLoginCredentials,
    ) -> AdminStoreResult<Vec<u8>> {
        let input = CredentialInput {
            email: &credentials.email,
            login_secret: credentials.login_secret.expose_secret(),
            totp_secret: credentials
                .totp_secret
                .as_ref()
                .map(ExposeSecret::expose_secret),
        };
        let mut plaintext = SecretBox::new(Box::new(
            serde_json::to_vec(&input).map_err(|_| invalid("serialize login credentials"))?,
        ));
        let mut nonce = [0; NONCE_LEN];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(|_| unavailable("generate login credential nonce"))?;
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(aad(account_id)),
                plaintext.expose_secret_mut(),
            )
            .map_err(|_| unavailable("encrypt login credentials"))?;
        let mut envelope =
            Vec::with_capacity(HEADER.len() + NONCE_LEN + plaintext.expose_secret().len());
        envelope.extend_from_slice(HEADER);
        envelope.extend_from_slice(&nonce);
        envelope.extend_from_slice(plaintext.expose_secret());
        Ok(envelope)
    }

    fn decrypt(
        &self,
        account_id: &str,
        envelope: &[u8],
    ) -> AdminStoreResult<AccountLoginCredentials> {
        let prefix_len = HEADER.len() + NONCE_LEN;
        if envelope.len() < prefix_len + TAG_LEN || !envelope.starts_with(HEADER) {
            return Err(invalid("login credential envelope format"));
        }
        let nonce: [u8; NONCE_LEN] = envelope[HEADER.len()..prefix_len]
            .try_into()
            .map_err(|_| invalid("login credential nonce format"))?;
        let mut ciphertext = SecretBox::new(Box::new(envelope[prefix_len..].to_vec()));
        let plaintext = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(aad(account_id)),
                ciphertext.expose_secret_mut(),
            )
            .map_err(|_| unavailable("authenticate stored login credentials"))?;
        let stored: StoredCredentials = serde_json::from_slice(plaintext)
            .map_err(|_| invalid("stored login credential content"))?;
        Ok(AccountLoginCredentials {
            email: stored.email,
            login_secret: stored.login_secret,
            totp_secret: stored.totp_secret,
        })
    }

    pub(super) async fn persist(
        &self,
        transaction: &mut Transaction<'_, Postgres>,
        account_id: &str,
        credentials: &AccountLoginCredentials,
    ) -> AdminStoreResult<()> {
        let encrypted = self.encrypt(account_id, credentials)?;
        sqlx::query(
            "insert into provider_account_login_credentials(account_id,encrypted_credentials) values($1,$2) on conflict(account_id) do update set encrypted_credentials=excluded.encrypted_credentials,updated_at=now()",
        )
        .bind(account_id)
        .bind(encrypted)
        .execute(&mut **transaction)
        .await
        .map_err(|source| unavailable("persist encrypted login credentials").with_source(source))?;
        Ok(())
    }
}

impl LoginCredentialStore for PgLoginCredentialStore {
    fn load<'a>(
        &'a self,
        account_id: &'a ProviderAccountId,
    ) -> BoxFuture<'a, Result<Option<AccountLoginCredentials>, AccountLoginError>> {
        Box::pin(async move {
            let encrypted: Option<Vec<u8>> = sqlx::query_scalar(
                "select encrypted_credentials from provider_account_login_credentials where account_id=$1",
            )
            .bind(account_id.as_str())
            .fetch_optional(&self.pool)
            .await
            .map_err(|_| AccountLoginError::Unavailable)?;
            encrypted
                .map(|envelope| {
                    self.decrypt(account_id.as_str(), &envelope)
                        .map_err(|_| AccountLoginError::Unavailable)
                })
                .transpose()
        })
    }
}

pub(super) async fn load_facts(
    pool: &PgPool,
    account_ids: &[ProviderAccountId],
) -> AdminStoreResult<BTreeMap<String, AccountAuthorizationFacts>> {
    if account_ids.is_empty() {
        return Ok(BTreeMap::new());
    }
    let ids = account_ids
        .iter()
        .map(ProviderAccountId::as_str)
        .collect::<Vec<_>>();
    let rows: Vec<(String, String, i64, bool)> = sqlx::query_as(
        "select a.id,a.egress_mode,a.egress_generation,exists(select 1 from provider_account_login_credentials c where c.account_id=a.id) from provider_accounts a where a.id=any($1)",
    )
    .bind(ids)
    .fetch_all(pool)
    .await
    .map_err(|source| unavailable("load account authorization facts").with_source(source))?;
    rows.into_iter()
        .map(|(id, mode, generation, has_login_credentials)| {
            Ok((
                id,
                AccountAuthorizationFacts {
                    egress_mode: parse_mode(&mode)?,
                    route_generation: u64::try_from(generation)
                        .map_err(|_| invalid("account egress generation"))?,
                    has_login_credentials,
                },
            ))
        })
        .collect()
}

pub(super) async fn commit_egress(
    pool: &PgPool,
    command: PreparedAccountEgress,
    context: &MutationContext,
) -> AdminStoreResult<AccountEgressResult> {
    ProviderAccountId::new(command.account_id.clone())
        .map_err(|_| invalid("account identifier"))?;
    let mut transaction = pool
        .begin()
        .await
        .map_err(|source| unavailable("begin account egress update").with_source(source))?;
    let result = async {
        super::oauth_operations::lock_config(&mut transaction).await?;
        let current: i64 = sqlx::query_scalar(
            "select egress_generation from provider_accounts where id=$1 for update",
        )
        .bind(&command.account_id)
        .fetch_optional(&mut *transaction)
        .await
        .map_err(|source| unavailable("load account egress generation").with_source(source))?
        .ok_or_else(|| AdminStoreError::new(AdminStoreErrorKind::NotFound, ENTITY, "account is absent"))?;
        if u64::try_from(current).ok() != Some(command.expected_generation) {
            return Err(egress_conflict());
        }
        let history: Option<(i64, Option<Uuid>)> = sqlx::query_as(
            "select generation,applying_operation_id from managed_routes where account_id=$1 for update",
        )
        .bind(&command.account_id)
        .fetch_optional(&mut *transaction)
        .await
        .map_err(|source| unavailable("load account managed route state").with_source(source))?;
        if history.as_ref().is_some_and(|(_, applying)| applying.is_some()) {
            return Err(egress_conflict());
        }
        let next = current.max(history.map_or(0, |(generation, _)| generation))
            .checked_add(1).ok_or_else(|| invalid("account egress generation exhausted"))?;
        let selection = match command.egress_mode {
            AccountEgressMode::Direct if command.proxy_id.is_none() && command.proxy.is_direct() => {
                AccountProxySelection::Direct
            }
            AccountEgressMode::CustomProxy if !command.proxy.is_direct() => {
                AccountProxySelection::Saved(command.proxy_id.clone()
                    .ok_or_else(|| invalid("custom proxy identifier"))?)
            }
            _ => return Err(invalid("explicit account egress selection")),
        };
        let (proxy_id, proxy) = super::proxies::resolve_proxy_selection(&mut transaction, &selection)
            .await.map_err(|error| crate::admin_store_error(ENTITY, error))?;
        let proxy = proxy.ok_or_else(|| invalid("explicit account egress connection"))?;
        if proxy.expose_url() != command.proxy.expose_url()
            || proxy.route_generation() > 0
            || proxy_id != command.proxy_id {
            return Err(egress_conflict());
        }
        sqlx::query(
            "update provider_accounts set egress_mode=$2,egress_generation=$3,managed_egress_required=false,outbound_proxy_id=$4,outbound_proxy_url=$5,(provider_quota_json,quota_observed_at)=(select provider_quota_json,quota_observed_at where quota_paused),updated_at=greatest(now(),updated_at) where id=$1",
        )
        .bind(&command.account_id).bind(command.egress_mode.as_str()).bind(next)
        .bind(&proxy_id).bind(proxy.expose_url())
        .execute(&mut *transaction).await
        .map_err(|source| unavailable("publish explicit account egress").with_source(source))?;
        let revision = super::bump_config_revision_in_transaction(&mut transaction).await
            .map_err(|error| crate::admin_store_error(ENTITY, error))?;
        super::managed_routes::audit(
            &mut transaction, context, MutationAuditOperation::ProviderAccountUpdate,
            &command.account_id, &["egress_mode", "egress_generation", "outbound_proxy"], Some(revision),
        ).await?;
        Ok(AccountEgressResult {
            account_id: command.account_id,
            egress_mode: command.egress_mode,
            proxy_id,
            route_generation: u64::try_from(next).map_err(|_| invalid("account egress generation"))?,
            config_revision: crate::admin_revision(revision)?,
        })
    }.await;
    match result {
        Ok(value) => {
            transaction.commit().await.map_err(|source| {
                unavailable("commit account egress update").with_source(source)
            })?;
            Ok(value)
        }
        Err(error) => match transaction.rollback().await {
            Ok(()) => Err(error),
            Err(cleanup) => Err(error.with_cleanup(cleanup)),
        },
    }
}

fn egress_conflict() -> AdminStoreError {
    AdminStoreError::new(
        AdminStoreErrorKind::Conflict,
        ENTITY,
        "account egress facts changed",
    )
}

pub(super) fn parse_mode(value: &str) -> AdminStoreResult<AccountEgressMode> {
    match value {
        "inherit" => Ok(AccountEgressMode::Inherit),
        "direct" => Ok(AccountEgressMode::Direct),
        "subscription_node" => Ok(AccountEgressMode::SubscriptionNode),
        "custom_proxy" => Ok(AccountEgressMode::CustomProxy),
        _ => Err(invalid("stored account egress mode")),
    }
}

fn aad(account_id: &str) -> Vec<u8> {
    let mut value = Vec::with_capacity(PURPOSE.len() + account_id.len());
    value.extend_from_slice(PURPOSE);
    value.extend_from_slice(account_id.as_bytes());
    value
}

fn load_or_create_key(path: &Path, create: bool) -> AdminStoreResult<LessSafeKey> {
    match File::open(path) {
        Ok(file) => return read_key(file),
        Err(source) if source.kind() == std::io::ErrorKind::NotFound => {}
        Err(source) => return Err(unavailable("open login deployment key").with_source(source)),
    }
    if !create {
        return Err(unavailable("login deployment key is missing"));
    }
    // 完整密钥先写入私有文件，再发布同目录链接以统一并发启动实例的密钥
    let temporary_path = path.with_file_name(format!(".login-key-{}.tmp", Uuid::new_v4()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temporary_path)
        .map_err(|source| unavailable("create login deployment key").with_source(source))?;
    let result = (|| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(std::fs::Permissions::from_mode(0o600))
                .map_err(|source| unavailable("set login key permissions").with_source(source))?;
        }
        let mut bytes = SecretBox::new(Box::new([0; KEY_LEN]));
        SystemRandom::new()
            .fill(bytes.expose_secret_mut())
            .map_err(|_| unavailable("generate login deployment key"))?;
        file.write_all(bytes.expose_secret())
            .and_then(|()| file.sync_all())
            .map_err(|source| unavailable("persist login deployment key").with_source(source))?;
        match std::fs::hard_link(&temporary_path, path) {
            Ok(()) => {
                #[cfg(unix)]
                {
                    let directory = path
                        .parent()
                        .filter(|value| !value.as_os_str().is_empty())
                        .unwrap_or(Path::new("."));
                    File::open(directory)
                        .and_then(|directory| directory.sync_all())
                        .map_err(|source| {
                            unavailable("persist login key directory").with_source(source)
                        })?;
                }
                make_key(bytes.expose_secret())
            }
            Err(source) if source.kind() == std::io::ErrorKind::AlreadyExists => {
                let file = File::open(path).map_err(|source| {
                    unavailable("open existing login deployment key").with_source(source)
                })?;
                read_key(file)
            }
            Err(source) => Err(unavailable("publish login deployment key").with_source(source)),
        }
    })();
    drop(file);
    match std::fs::remove_file(&temporary_path) {
        Ok(()) => result,
        Err(cleanup) => Err(match result {
            Err(error) => error.with_cleanup(cleanup),
            Ok(_) => unavailable("remove login key temporary file").with_source(cleanup),
        }),
    }
}

fn read_key(mut file: File) -> AdminStoreResult<LessSafeKey> {
    let metadata = file
        .metadata()
        .map_err(|source| unavailable("inspect login deployment key").with_source(source))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o777 != 0o600 {
            return Err(unavailable("login deployment key requires mode 0600"));
        }
    }
    if !metadata.is_file() || metadata.len() != KEY_LEN as u64 {
        return Err(unavailable(
            "login deployment key requires exactly 32 bytes",
        ));
    }
    let mut bytes = SecretBox::new(Box::new([0; KEY_LEN]));
    file.read_exact(bytes.expose_secret_mut())
        .map_err(|source| unavailable("read login deployment key").with_source(source))?;
    make_key(bytes.expose_secret())
}

fn make_key(bytes: &[u8; KEY_LEN]) -> AdminStoreResult<LessSafeKey> {
    UnboundKey::new(&aead::AES_256_GCM, bytes)
        .map(LessSafeKey::new)
        .map_err(|_| unavailable("initialize login credential encryption"))
}

fn invalid(message: &str) -> AdminStoreError {
    AdminStoreError::new(AdminStoreErrorKind::Invalid, ENTITY, message)
}

fn unavailable(message: &str) -> AdminStoreError {
    AdminStoreError::new(AdminStoreErrorKind::Unavailable, ENTITY, message)
}
