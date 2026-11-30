//! OpenAI 官方 ID token 的签名与 OIDC 绑定校验

use std::time::Duration;

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use gateway_core::account::{AccountLoginError, OutboundProxy};
use jsonwebtoken::{
    Algorithm, DecodingKey, Validation, decode, decode_header, get_current_timestamp,
};
use reqwest::{Client, redirect::Policy};
use secrecy::{ExposeSecret as _, SecretString};
use serde::Deserialize;
use subtle::ConstantTimeEq as _;

use crate::transport::tls::{build_reqwest_client_with_custom_ca, ensure_rustls_provider};

const OFFICIAL_ISSUER: &str = "https://auth.openai.com";
const OFFICIAL_JWKS_URI: &str = "https://auth.openai.com/.well-known/jwks.json";
const MAX_TOKEN_BYTES: usize = 64 * 1024;
const MAX_JWKS_BYTES: usize = 256 * 1024;
const MAX_JWKS_KEYS: usize = 32;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// 校验结果仅暴露已验签的身份字段；所有 token 留在调用方的秘密对象中
pub(crate) struct OpenAiOidcIdentity {
    pub(crate) subject: String,
    pub(crate) email: Option<String>,
}

#[derive(Clone, Deserialize)]
struct IdTokenClaims {
    iss: String,
    sub: String,
    aud: Audience,
    exp: u64,
    iat: u64,
    #[serde(default)]
    azp: Option<String>,
    #[serde(default)]
    nonce: Option<String>,
    #[serde(default)]
    email: Option<String>,
}

#[derive(Clone, Deserialize)]
#[serde(untagged)]
enum Audience {
    Single(String),
    Multiple(Vec<String>),
}

impl Audience {
    fn matches(&self, client_id: &str, authorized_party: Option<&str>) -> bool {
        if authorized_party.is_some_and(|value| value != client_id) {
            return false;
        }
        match self {
            Self::Single(value) => value == client_id,
            Self::Multiple(values) => {
                !values.is_empty()
                    && values.len() <= 16
                    && values.iter().all(|value| valid_text(value, 512))
                    && values.iter().any(|value| value == client_id)
                    && (values.len() == 1 || authorized_party == Some(client_id))
            }
        }
    }
}

#[derive(Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Deserialize)]
struct Jwk {
    kty: String,
    #[serde(default)]
    kid: Option<String>,
    #[serde(default, rename = "use")]
    usage: Option<String>,
    #[serde(default)]
    alg: Option<String>,
    #[serde(default)]
    key_ops: Option<Vec<String>>,
    #[serde(default)]
    n: Option<String>,
    #[serde(default)]
    e: Option<String>,
    #[serde(default)]
    d: Option<serde_json::Value>,
}

/// JWKS 地址由 Provider 固定；所选出口沿用授权请求的路由与准入语义
pub(crate) async fn verify_id_token(
    id_token: &SecretString,
    client_id: &str,
    expected_nonce: Option<&SecretString>,
    proxy: Option<&OutboundProxy>,
) -> Result<OpenAiOidcIdentity, AccountLoginError> {
    let token = id_token.expose_secret();
    if token.is_empty()
        || token.len() > MAX_TOKEN_BYTES
        || token.matches('.').count() != 2
        || token
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
        || !valid_text(client_id, 512)
    {
        return Err(AccountLoginError::InvalidToken);
    }
    let header = decode_header(token).map_err(|_| AccountLoginError::InvalidToken)?;
    if header.alg != Algorithm::RS256 || header.typ.as_deref().is_some_and(|value| value != "JWT") {
        return Err(AccountLoginError::InvalidToken);
    }
    let kid = header
        .kid
        .as_deref()
        .filter(|value| valid_text(value, 128))
        .ok_or(AccountLoginError::InvalidToken)?;
    let encoded_header = token
        .split('.')
        .next()
        .ok_or(AccountLoginError::InvalidToken)?;
    let header_json: serde_json::Value = serde_json::from_slice(
        &URL_SAFE_NO_PAD
            .decode(encoded_header)
            .map_err(|_| AccountLoginError::InvalidToken)?,
    )
    .map_err(|_| AccountLoginError::InvalidToken)?;
    if ["crit", "b64", "jku", "x5u"]
        .iter()
        .any(|field| header_json.get(field).is_some())
    {
        return Err(AccountLoginError::InvalidToken);
    }
    let key = fetch_decoding_key(kid, proxy).await?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.leeway = 0;
    validation.validate_exp = true;
    validation.validate_nbf = true;
    validation.validate_aud = true;
    validation.set_issuer(&[OFFICIAL_ISSUER]);
    validation.set_audience(&[client_id]);
    validation.set_required_spec_claims(&["iss", "sub", "aud", "exp", "iat"]);
    let claims = decode::<IdTokenClaims>(token, &key, &validation)
        .map_err(|_| AccountLoginError::InvalidToken)?
        .claims;
    let now = get_current_timestamp();
    if claims.iss != OFFICIAL_ISSUER
        || !valid_text(&claims.sub, 512)
        || !claims.aud.matches(client_id, claims.azp.as_deref())
        || claims.exp <= now
        || claims.iat > now.saturating_add(60)
        || claims.iat >= claims.exp
        || claims
            .email
            .as_deref()
            .is_some_and(|value| !valid_text(value, 512))
    {
        return Err(AccountLoginError::InvalidToken);
    }
    if let Some(expected) = expected_nonce {
        let expected = expected.expose_secret();
        let actual = claims
            .nonce
            .as_deref()
            .ok_or(AccountLoginError::InvalidToken)?;
        if !valid_text(expected, 512) || !bool::from(actual.as_bytes().ct_eq(expected.as_bytes())) {
            return Err(AccountLoginError::InvalidToken);
        }
    }
    Ok(OpenAiOidcIdentity {
        subject: claims.sub,
        email: claims.email,
    })
}

async fn fetch_decoding_key(
    kid: &str,
    proxy: Option<&OutboundProxy>,
) -> Result<DecodingKey, AccountLoginError> {
    gateway_egress::admit(proxy)
        .await
        .map_err(|_| AccountLoginError::Network)?;
    ensure_rustls_provider();
    let builder = gateway_egress::http_client(proxy)
        .map_err(|_| AccountLoginError::Network)?
        .redirect(Policy::none())
        .connect_timeout(REQUEST_TIMEOUT)
        .timeout(REQUEST_TIMEOUT);
    let client: Client =
        build_reqwest_client_with_custom_ca(builder).map_err(|_| AccountLoginError::Network)?;
    let mut response = client
        .get(OFFICIAL_JWKS_URI)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|_| AccountLoginError::Network)?;
    match response.status().as_u16() {
        200 => {}
        429 => return Err(AccountLoginError::RateLimited),
        500..=599 => return Err(AccountLoginError::Network),
        _ => return Err(AccountLoginError::Unavailable),
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_JWKS_BYTES as u64)
    {
        return Err(AccountLoginError::InvalidToken);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| AccountLoginError::Network)?
    {
        if body
            .len()
            .checked_add(chunk.len())
            .is_none_or(|length| length > MAX_JWKS_BYTES)
        {
            return Err(AccountLoginError::InvalidToken);
        }
        body.extend_from_slice(&chunk);
    }
    let jwks: Jwks = serde_json::from_slice(&body).map_err(|_| AccountLoginError::InvalidToken)?;
    if jwks.keys.is_empty() || jwks.keys.len() > MAX_JWKS_KEYS {
        return Err(AccountLoginError::InvalidToken);
    }
    let mut matches = jwks
        .keys
        .into_iter()
        .filter(|key| key.kid.as_deref() == Some(kid));
    let key = matches.next().ok_or(AccountLoginError::InvalidToken)?;
    if matches.next().is_some()
        || key.kty != "RSA"
        || key.d.is_some()
        || key.usage.as_deref().is_some_and(|value| value != "sig")
        || key.alg.as_deref().is_some_and(|value| value != "RS256")
        || key
            .key_ops
            .as_ref()
            .is_some_and(|values| values.is_empty() || values.iter().any(|value| value != "verify"))
    {
        return Err(AccountLoginError::InvalidToken);
    }
    let modulus = key.n.as_deref().ok_or(AccountLoginError::InvalidToken)?;
    let exponent = key.e.as_deref().ok_or(AccountLoginError::InvalidToken)?;
    let modulus_bytes = URL_SAFE_NO_PAD
        .decode(modulus)
        .map_err(|_| AccountLoginError::InvalidToken)?;
    let exponent_bytes = URL_SAFE_NO_PAD
        .decode(exponent)
        .map_err(|_| AccountLoginError::InvalidToken)?;
    if !(256..=1024).contains(&modulus_bytes.len())
        || modulus_bytes.first() == Some(&0)
        || exponent_bytes.is_empty()
        || exponent_bytes.len() > 8
    {
        return Err(AccountLoginError::InvalidToken);
    }
    DecodingKey::from_rsa_components(modulus, exponent).map_err(|_| AccountLoginError::InvalidToken)
}

fn valid_text(value: &str, max_bytes: usize) -> bool {
    !value.is_empty() && value.len() <= max_bytes && value.chars().all(|ch| !ch.is_control())
}
