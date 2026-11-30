//! 授权中心的显式出口、配置存在事实与登录请求

use gateway_core::account::OutboundProxy;
use secrecy::SecretString;
use serde::{Deserialize, Serialize};

use super::Revision;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountEgressMode {
    #[default]
    Inherit,
    Direct,
    SubscriptionNode,
    CustomProxy,
}

impl AccountEgressMode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Inherit => "inherit",
            Self::Direct => "direct",
            Self::SubscriptionNode => "subscription_node",
            Self::CustomProxy => "custom_proxy",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AccountAuthorizationFacts {
    pub egress_mode: AccountEgressMode,
    pub route_generation: u64,
    pub has_login_credentials: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateAccountEgress {
    pub account_id: String,
    pub egress_mode: AccountEgressMode,
    pub proxy_id: Option<String>,
    pub source_id: Option<String>,
    pub node_id: Option<String>,
}

/// 自定义代理由服务层解析，Store 提交时再核对当前启用配置
#[derive(Debug, Clone)]
pub struct PreparedAccountEgress {
    pub account_id: String,
    pub egress_mode: AccountEgressMode,
    pub proxy_id: Option<String>,
    pub proxy: OutboundProxy,
    pub expected_generation: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AccountEgressResult {
    pub account_id: String,
    pub egress_mode: AccountEgressMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proxy_id: Option<String>,
    pub route_generation: u64,
    pub config_revision: Revision,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoginAccount {
    pub operation_id: String,
    pub provider: String,
    pub name: String,
    pub account_id: Option<String>,
    pub egress_mode: Option<String>,
    pub proxy_id: Option<String>,
    pub source_id: Option<String>,
    pub node_id: Option<String>,
    pub email: String,
    #[serde(rename = "password")]
    pub login_secret: SecretString,
    pub totp_secret: Option<SecretString>,
}
