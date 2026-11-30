"""OpenAI 登录挑战适配，来源与 MIT 许可见本目录 NOTICE 和 LICENSE"""
from __future__ import annotations

import base64
import json
import random
import time
import uuid

from protocol import Budget, LoginError, SENTINEL_ORIGIN, USER_AGENT, response_json


class SentinelTokenGenerator:
    """按参考协议构造一次登录的挑战响应"""

    def __init__(self, device_id: str, budget: Budget):
        self.device_id = device_id
        self.budget = budget
        self.sid = str(uuid.uuid4())

    @staticmethod
    def protocol_value(text: str) -> str:
        value = 2166136261
        for char in text:
            value ^= ord(char)
            value = (value * 16777619) & 0xFFFFFFFF
        value ^= value >> 16
        value = (value * 2246822507) & 0xFFFFFFFF
        value ^= value >> 13
        value = (value * 3266489909) & 0xFFFFFFFF
        value ^= value >> 16
        return format(value & 0xFFFFFFFF, "08x")

    def config(self) -> list:
        now = random.uniform(1000, 50000)
        return [
            "1920x1080", time.strftime(
                "%a %b %d %Y %H:%M:%S GMT+0000 (Coordinated Universal Time)", time.gmtime()
            ), 4294705152, random.random(), USER_AGENT,
            "https://sentinel.openai.com/sentinel/20260124ceb8/sdk.js",
            None, None, "en-US", random.random(),
            random.choice(["vendorSub-undefined", "plugins-undefined", "mimeTypes-undefined", "hardwareConcurrency-undefined"]),
            random.choice(["location", "implementation", "URL", "documentURI", "compatMode"]),
            random.choice(["Object", "Function", "Array", "Number", "parseFloat", "undefined"]),
            now, self.sid, "", random.choice([4, 8, 12, 16]), time.time() * 1000 - now,
        ]

    @staticmethod
    def encode(data) -> str:
        return base64.b64encode(json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()).decode("ascii")

    def requirements(self) -> str:
        data = self.config()
        data[3] = 1
        data[9] = round(random.uniform(5, 50))
        return "gAAAAAC" + self.encode(data)

    def proof(self, seed: str, difficulty: str) -> str:
        if not seed or not difficulty or len(difficulty) > 8 or any(c not in "0123456789abcdef" for c in difficulty):
            raise LoginError("sentinel_challenge_invalid", "sentinel")
        start = time.monotonic()
        data = self.config()
        for counter in range(500_000):
            if counter % 256 == 0:
                self.budget.remaining()
            data[3] = counter
            data[9] = round((time.monotonic() - start) * 1000)
            payload = self.encode(data)
            if self.protocol_value(seed + payload)[:len(difficulty)] <= difficulty:
                return "gAAAAAB" + payload + "~S"
        raise LoginError("sentinel_challenge_incomplete", "sentinel")


def build_sentinel_token(session, device_id: str, flow: str, budget: Budget) -> tuple[str, str]:
    generator = SentinelTokenGenerator(device_id, budget)
    response = budget.request(
        session, "POST", SENTINEL_ORIGIN + "/backend-api/sentinel/req", "sentinel",
        data=json.dumps({"p": generator.requirements(), "id": device_id, "flow": flow}),
        headers={"Content-Type": "text/plain;charset=UTF-8", "Referer": SENTINEL_ORIGIN + "/backend-api/sentinel/frame.html", "Origin": SENTINEL_ORIGIN},
    )
    data = response_json(response, "sentinel")
    token = data.get("token")
    if not isinstance(token, str) or not token:
        raise LoginError("sentinel_challenge_required", "sentinel")
    challenge = data.get("proofofwork") or {}
    if not isinstance(challenge, dict):
        raise LoginError("sentinel_challenge_invalid", "sentinel")
    proof = generator.requirements()
    if challenge.get("required"):
        proof = generator.proof(str(challenge.get("seed") or ""), str(challenge.get("difficulty") or "0"))
    header = json.dumps({"p": proof, "t": "", "c": token, "id": device_id, "flow": flow}, separators=(",", ":"))
    return header, "0" + token
