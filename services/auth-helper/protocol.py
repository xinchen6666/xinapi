"""固定 OpenAI 登录协议的安全错误与请求预算"""
from __future__ import annotations

import time
from urllib.parse import urlsplit

AUTH_ORIGIN = "https://auth.openai.com"
SENTINEL_ORIGIN = "https://sentinel.openai.com"
CLIENT_ID = "app_2SKx67EdpoN0G6j64rFvigXD"
REDIRECT_URI = "https://platform.openai.com/auth/callback"
TOKEN_ENDPOINT = AUTH_ORIGIN + "/api/accounts/oauth/token"
SCOPE = "openid profile email offline_access"
CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
CODEX_SCOPE = SCOPE + " api.connectors.read api.connectors.invoke"
OAUTH_PROFILES = {
    CLIENT_ID: {
        "redirect_uri": REDIRECT_URI,
        "authorize_endpoint": AUTH_ORIGIN + "/api/accounts/authorize",
        "token_endpoint": TOKEN_ENDPOINT,
        "scope": SCOPE,
        "json_tokens": True,
    },
    CODEX_CLIENT_ID: {
        "redirect_uri": "http://localhost:1455/auth/callback",
        "authorize_endpoint": AUTH_ORIGIN + "/oauth/authorize",
        "token_endpoint": AUTH_ORIGIN + "/oauth/token",
        "scope": CODEX_SCOPE,
        "json_tokens": False,
    },
}
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/136.0.0.0 Safari/537.36"
)
MAX_BODY_BYTES = 1024 * 1024
SEND_AUTHORIZER = None


def set_send_authorizer(authorizer) -> None:
    """受控父进程在每次认证发送前复核当前账号出口"""
    global SEND_AUTHORIZER
    SEND_AUTHORIZER = authorizer


class LoginError(Exception):
    """仅携带可公开的机器码和处理阶段"""

    def __init__(self, code: str, stage: str, status: int | None = None):
        super().__init__(code)
        self.code = code
        self.stage = stage
        self.status = status

    def result(self) -> dict:
        value = {"ok": False, "error": self.code, "stage": self.stage}
        if self.status is not None:
            value["upstream_status"] = self.status
        return value


class Budget:
    """一次登录共享总时限与固定可信认证主机"""

    def __init__(self, seconds: float = 150):
        self.deadline = time.monotonic() + seconds

    def remaining(self) -> float:
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise LoginError("login_timeout", "request")
        return remaining

    def request(self, session, method: str, url: str, stage: str, **kwargs):
        parsed = urlsplit(url)
        if (parsed.scheme != "https" or parsed.hostname not in {
            "auth.openai.com", "sentinel.openai.com"
        } or parsed.port not in {None, 443} or parsed.username or parsed.password):
            raise LoginError("authorization_target_invalid", stage)
        if SEND_AUTHORIZER is not None:
            self.remaining()
            SEND_AUTHORIZER(stage)
        try:
            response = session.request(
                method, url, allow_redirects=False,
                timeout=min(30.0, self.remaining()), **kwargs,
            )
        except LoginError:
            raise
        except Exception:
            raise LoginError("upstream_network_error", stage) from None
        self.remaining()
        if len(response.content) > MAX_BODY_BYTES:
            raise LoginError("upstream_response_too_large", stage)
        return response


def response_json(response, stage: str) -> dict:
    """上游正文只在进程内解析，错误响应保持脱敏"""
    if response.status_code == 429:
        raise LoginError("upstream_rate_limited", stage, 429)
    if response.status_code >= 500:
        raise LoginError("upstream_unavailable", stage, response.status_code)
    if response.status_code != 200:
        code = "credentials_rejected" if stage in {"password", "mfa"} else "authorization_rejected"
        raise LoginError(code, stage, response.status_code)
    try:
        data = response.json()
    except Exception:
        raise LoginError("upstream_response_invalid", stage) from None
    if not isinstance(data, dict):
        raise LoginError("upstream_response_invalid", stage)
    return data
