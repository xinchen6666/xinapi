#!/usr/bin/env python3
"""受控 JSON 管道的 OpenAI 登录与刷新执行器"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import secrets
import signal
import struct
import sys
import time
import uuid
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

from protocol import (
    AUTH_ORIGIN, CLIENT_ID, MAX_BODY_BYTES, OAUTH_PROFILES, REDIRECT_URI, SCOPE,
    TOKEN_ENDPOINT, USER_AGENT, Budget, LoginError, response_json, set_send_authorizer,
)
from sentinel import build_sentinel_token


def totp_code(secret: str, instant: float | None = None) -> str:
    normalized = secret.replace(" ", "").upper().rstrip("=")
    try:
        key = base64.b32decode(normalized + "=" * (-len(normalized) % 8))
    except (binascii.Error, ValueError):
        raise LoginError("totp_secret_invalid", "mfa") from None
    if not key:
        raise LoginError("totp_secret_invalid", "mfa")
    counter = int((time.time() if instant is None else instant) // 30)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 15
    code = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def callback_code(url: str, state: str, redirect_uri: str = REDIRECT_URI) -> str | None:
    parsed = urlsplit(url)
    expected = urlsplit(redirect_uri)
    if (parsed.scheme, parsed.hostname, parsed.port, parsed.path) != (
        expected.scheme, expected.hostname, expected.port, expected.path
    ) or parsed.username or parsed.password or parsed.fragment:
        return None
    query = parse_qs(parsed.query, keep_blank_values=True)
    if query.get("error"):
        raise LoginError("authorization_rejected", "callback")
    states, codes = query.get("state", []), query.get("code", [])
    if len(states) != 1 or not hmac.compare_digest(states[0], state) or len(codes) != 1 or not codes[0]:
        raise LoginError("authorization_callback_invalid", "callback")
    if "iss" in query and query["iss"] != [AUTH_ORIGIN]:
        raise LoginError("authorization_callback_invalid", "callback")
    return codes[0]


def follow_authorization(session, budget: Budget, url: str, state: str, redirect_uri: str = REDIRECT_URI) -> tuple[str, dict | None]:
    """只跟随认证站点，回调中的授权码在本地读取"""
    for _ in range(10):
        code = callback_code(url, state, redirect_uri)
        if code is not None:
            return code, None
        response = budget.request(session, "GET", url, "authorize")
        if response.status_code in {301, 302, 303, 307, 308}:
            location = response.headers.get("Location", "")
            if not location:
                raise LoginError("authorization_redirect_invalid", "authorize")
            url = urljoin(url, location)
            continue
        if response.status_code != 200:
            response_json(response, "authorize")
        if "json" in response.headers.get("Content-Type", ""):
            return "", response_json(response, "authorize")
        return "", None
    raise LoginError("authorization_redirect_limit", "authorize")


def token_result(data: dict, client_id: str, nonce: str = "") -> dict:
    access = data.get("access_token")
    if not isinstance(access, str) or not access:
        raise LoginError("token_response_invalid", "token")
    profile = OAUTH_PROFILES[client_id]
    result = {"ok": True, "access_token": access, "oauth_client_id": client_id,
              "token_endpoint": profile["token_endpoint"]}
    if isinstance(data.get("scope"), str):
        result["oauth_scope"] = data["scope"]
    elif nonce:
        result["oauth_scope"] = profile["scope"]
    for field in ("refresh_token", "id_token"):
        value = data.get(field)
        if value is not None:
            if not isinstance(value, str) or not value:
                raise LoginError("token_response_invalid", "token")
            result[field] = value
    expires = data.get("expires_in")
    if expires is not None:
        if isinstance(expires, bool) or not isinstance(expires, int) or expires <= 0:
            raise LoginError("token_response_invalid", "token")
        result["expires_in"] = expires
    if nonce:
        result["id_token_nonce"] = nonce
    return result


def perform(command: dict, session_factory=None) -> dict:
    """账号验证与持久化由 CPR 调用方完成，本模块返回固定端点的交换结果"""
    if not isinstance(command, dict) or command.get("action") not in {"login", "refresh"}:
        raise LoginError("request_invalid", "input")
    mode = command.get("egress_mode")
    proxy = command.get("proxy_url", "")
    if not isinstance(proxy, str) or len(proxy) > 8192:
        raise LoginError("egress_invalid", "input")
    if mode == "direct":
        if proxy:
            raise LoginError("egress_invalid", "input")
    elif mode in {"custom_proxy", "subscription_node"}:
        parsed = urlsplit(proxy)
        try:
            port = parsed.port
        except ValueError:
            raise LoginError("egress_invalid", "input") from None
        if parsed.scheme not in {"http", "https", "socks5", "socks5h"} or not parsed.hostname or port == 0 or (parsed.scheme in {"socks5", "socks5h"} and port is None) or parsed.query or parsed.fragment or parsed.path not in {"", "/"}:
            raise LoginError("egress_invalid", "input")
    else:
        raise LoginError("egress_invalid", "input")
    if any(c in proxy for c in "\r\n\x00"):
        raise LoginError("egress_invalid", "input")
    action = command["action"]
    email = command.get("email", "")
    password = command.get("password", "")
    totp = command.get("totp_secret", "")
    refresh = command.get("refresh_token", "")
    if action == "login":
        if not isinstance(email, str) or not 3 <= len(email) <= 254 or "@" not in email or any(c.isspace() for c in email):
            raise LoginError("credentials_invalid", "input")
        if not isinstance(password, str) or not 1 <= len(password) <= 1024 or any(c in password for c in "\r\n\x00"):
            raise LoginError("credentials_invalid", "input")
        if not isinstance(totp, str) or len(totp) > 256:
            raise LoginError("totp_secret_invalid", "input")
        if totp:
            totp_code(totp)
    elif not isinstance(refresh, str) or not 1 <= len(refresh) <= 16384 or any(c.isspace() for c in refresh):
        raise LoginError("refresh_token_invalid", "input")
    client_id = command.get("oauth_client_id", CLIENT_ID)
    if not isinstance(client_id, str) or client_id not in OAUTH_PROFILES:
        raise LoginError("oauth_client_unsupported", "input")
    profile = OAUTH_PROFILES[client_id]
    redirect_uri = profile["redirect_uri"]
    options = {"impersonate": "chrome136", "verify": True, "trust_env": False,
               "proxy": proxy, "headers": {"User-Agent": USER_AGENT,
               "sec-ch-ua": '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"'}}
    if session_factory is None:
        try:
            from curl_cffi import CurlOpt, requests
        except ImportError:
            raise LoginError("dependencies_missing", "runtime") from None
        # libcurl 的显式 PROXY 值确保本机直连与进程环境代理相互独立
        options["curl_options"] = {CurlOpt.PROXY: proxy}
        session_factory = requests.Session
    budget = Budget()
    try:
        session = session_factory(**options)
    except Exception:
        raise LoginError("transport_configuration_invalid", "runtime") from None
    try:
        if action == "refresh":
            payload = {"client_id": client_id, "grant_type": "refresh_token", "refresh_token": refresh}
            response = budget.request(session, "POST", profile["token_endpoint"], "refresh", **{
                "json" if profile["json_tokens"] else "data": payload,
            })
            if response.status_code in {400, 401}:
                try:
                    data = response.json()
                    error = data.get("error") if isinstance(data, dict) else None
                    reason = error.get("code") if isinstance(error, dict) else error
                except Exception:
                    reason = None
                if reason in {"invalid_grant", "refresh_token_expired", "refresh_token_reused", "refresh_token_invalidated"}:
                    raise LoginError("refresh_token_rejected", "refresh", response.status_code)
            return token_result(response_json(response, "refresh"), client_id)
        device = str(uuid.uuid4())
        session.cookies.set("oai-did", device, domain="auth.openai.com")
        verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
        state, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        params = {"client_id": client_id, "redirect_uri": redirect_uri,
                  "device_id": device, "max_age": "0", "login_hint": email,
                  "scope": profile["scope"], "response_type": "code",
                  "response_mode": "query", "state": state, "nonce": nonce,
                  "code_challenge": challenge, "code_challenge_method": "S256"}
        if profile["json_tokens"]:
            params.update({"issuer": AUTH_ORIGIN, "audience": "https://api.openai.com/v1",
                           "screen_hint": "login_or_signup", "auth0Client": "eyJuYW1lIjoiYXV0aDAtc3BhLWpzIiwidmVyc2lvbiI6IjEuMjEuMCJ9"})
        else:
            params.update({"id_token_add_organizations": "true", "codex_cli_simplified_flow": "true"})
        code, _ = follow_authorization(session, budget, profile["authorize_endpoint"] + "?" + urlencode(params), state, redirect_uri)
        if not code:
            headers = {"Content-Type": "application/json", "Origin": AUTH_ORIGIN,
                       "Referer": AUTH_ORIGIN + "/email-verification", "oai-device-id": device}
            sentinel, cookie = build_sentinel_token(session, device, "password_verify", budget)
            headers["openai-sentinel-token"] = sentinel
            session.cookies.set("oai-sc", cookie, domain=".openai.com")
            response = budget.request(session, "POST", AUTH_ORIGIN + "/api/accounts/password/verify", "password", headers=headers, json={"password": password})
            data = response_json(response, "password")
            page = data.get("page") or {}
            if isinstance(page, dict) and page.get("type") == "mfa_challenge":
                payload = page.get("payload") or {}
                factor = payload.get("factor_id") if isinstance(payload, dict) else None
                if not factor and isinstance(payload, dict):
                    factors = payload.get("factors") or []
                    factor = next((f.get("id") for f in factors if isinstance(f, dict) and f.get("type") in {"totp", "otp"}), None)
                if not totp or not isinstance(factor, str) or not factor:
                    raise LoginError("manual_verification_required", "mfa")
                sentinel, cookie = build_sentinel_token(session, device, "verify_mfa", budget)
                headers["openai-sentinel-token"] = sentinel
                session.cookies.set("oai-sc", cookie, domain=".openai.com")
                response = budget.request(session, "POST", AUTH_ORIGIN + "/api/accounts/mfa/verify", "mfa", headers=headers, json={"id": factor, "type": "totp", "code": totp_code(totp)})
                data = response_json(response, "mfa")
            continuation = data.get("continue_url")
            if not isinstance(continuation, str) or not continuation:
                raise LoginError("manual_verification_required", "authorize")
            code, _ = follow_authorization(session, budget, urljoin(AUTH_ORIGIN, continuation), state, redirect_uri)
            if not code:
                raise LoginError("manual_verification_required", "authorize")
        payload = {"client_id": client_id, "code_verifier": verifier,
                   "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri}
        response = budget.request(session, "POST", profile["token_endpoint"], "token", **{
            "json" if profile["json_tokens"] else "data": payload,
        })
        return token_result(response_json(response, "token"), client_id, nonce)
    finally:
        session.close()


def run(command: dict, session_factory=None) -> dict:
    try:
        return perform(command, session_factory)
    except LoginError as error:
        return error.result()
    except Exception:
        return {"ok": False, "error": "login_unavailable", "stage": "runtime"}


def main() -> None:
    controlled = sys.argv[1:] == ["--admission"]
    if sys.argv[1:] and not controlled:
        sys.stdout.write('{"ok":false,"error":"request_invalid","stage":"input"}\n')
        return

    def authorize_send(stage: str) -> None:
        sys.stdout.write(json.dumps({"event": "admission", "stage": stage}) + "\n")
        sys.stdout.flush()
        acknowledgement = sys.stdin.buffer.readline(1025)
        try:
            value = json.loads(acknowledgement)
        except (ValueError, UnicodeError):
            raise LoginError("egress_unavailable", stage) from None
        if not isinstance(value, dict) or set(value) != {"allowed"} or value["allowed"] is not True:
            raise LoginError("egress_unavailable", stage)

    if controlled:
        set_send_authorizer(authorize_send)

    def deadline_expired(_signum, _frame):
        raise LoginError("login_timeout", "runtime")
    if hasattr(signal, "SIGALRM"):
        signal.signal(signal.SIGALRM, deadline_expired)
        signal.alarm(155)
    try:
        raw = (sys.stdin.buffer.readline(MAX_BODY_BYTES + 1) if controlled
               else sys.stdin.buffer.read(MAX_BODY_BYTES + 1))
        if len(raw) > MAX_BODY_BYTES:
            raise LoginError("request_too_large", "input")
        try:
            command = json.loads(raw)
        except (ValueError, UnicodeError):
            raise LoginError("request_invalid", "input") from None
        result = run(command)
    except LoginError as error:
        result = error.result()
    except Exception:
        result = {"ok": False, "error": "login_unavailable", "stage": "runtime"}
    if hasattr(signal, "SIGALRM"):
        signal.alarm(0)
    sys.stdout.write(json.dumps(result, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
