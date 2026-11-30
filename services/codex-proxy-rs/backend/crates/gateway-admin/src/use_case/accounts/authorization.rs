//! 授权中心沿原有 Provider 导出与审计链读取管理员明确选中的账号

use super::*;

impl DefaultAccountsService {
    pub(super) async fn export_selected_credentials(
        &self,
        context: &MutationContext,
        account_ids: Vec<ProviderAccountId>,
        authorization_center: bool,
    ) -> Result<AccountExportBundle, AdminError> {
        if account_ids.is_empty() || account_ids.len() > 200 {
            return Err(AdminError::invalid("账号导出数量必须在 1 到 200 之间"));
        }
        if account_ids.iter().collect::<BTreeSet<_>>().len() != account_ids.len() {
            return Err(AdminError::invalid("账号导出列表包含重复 ID"));
        }
        let exported_ids = account_ids.clone();
        let mut grouped = BTreeMap::<ProviderKind, Vec<ProviderAccountId>>::new();
        for account_id in account_ids {
            let account = self.load_account(&account_id).await?;
            grouped
                .entry(account.account.provider_kind)
                .or_default()
                .push(account_id);
        }
        let groups = grouped
            .into_iter()
            .map(|(kind, ids)| {
                let provider = self
                    .providers
                    .require(&kind)
                    .map_err(|error| map_provider_error(error, "provider account export"))?;
                Ok((kind, provider, ids))
            })
            .collect::<Result<Vec<_>, AdminError>>()?;
        let mut documents = Vec::with_capacity(groups.len());
        for (kind, provider, ids) in groups {
            let credentials = if authorization_center {
                self.accounts
                    .load_credentials_for_authorization_export(&kind, &ids)
                    .await
            } else {
                self.accounts.load_credentials_for_export(&kind, &ids).await
            }
            .map_err(|error| map_store_error(error, "provider account export"))?;
            documents.push(
                provider
                    .export_credentials(credentials)
                    .await
                    .map_err(|error| map_provider_error(error, "provider account export"))?,
            );
        }
        self.accounts
            .record_credential_export(&exported_ids, context)
            .await
            .map_err(|error| map_store_error(error, "provider account export audit"))?;
        Ok(AccountExportBundle {
            exported_at: Utc::now(),
            documents,
        })
    }
}
