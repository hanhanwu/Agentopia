from __future__ import annotations

import asyncio
import json
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import urlsplit

import httpx

_DIMENSIONS = ("connection", "interaction", "security")
_DYNAMIC = {"not_selected", "static_only", "unavailable", "partial", "available"}
_MAX_RESPONSE = 512 * 1024


class AgentopiaError(Exception):
    """A bounded, credential-free error. Assessment POSTs are never retried automatically."""

    def __init__(self, message: str, *, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


class RateLimitError(AgentopiaError):
    def __init__(self, retry_after: float | None):
        super().__init__("Agentopia is busy. Retry after the indicated delay.", status_code=429)
        self.retry_after = retry_after


def _url(value: str, *, endpoint: bool = False) -> str:
    try:
        p = urlsplit(value)
        local = p.hostname in {"localhost", "127.0.0.1", "::1"}
        if (not p.hostname or p.username is not None or p.password is not None or p.fragment
                or (p.scheme != "https" and not (not endpoint and p.scheme == "http" and local))
                or (not endpoint and p.query) or any(c.isspace() for c in value)
                or (endpoint and len(value) > 2048) or p.port == 0):
            raise ValueError
        if endpoint:
            # Match server URL canonicalization: host casing, default ports,
            # dot segments and the trailing slash on an empty path.
            parsed = httpx.URL(value)
            # raw_path supplies "/" for an empty path; rebuilding preserves it.
            return str(parsed.copy_with(raw_path=parsed.raw_path))
    except (ValueError, TypeError, httpx.InvalidURL):
        raise ValueError("Use an HTTPS URL without embedded credentials or a fragment.") from None
    return value.rstrip("/")


@dataclass(repr=False)
class Assessment:
    """One backend-selected trust score; full validated data stays in scores.

    `combined` means Static + Dynamic using available retained evidence, not new
    tool execution. `interaction` is the wire name for Capability. Missing scores
    stay None. assessed_at dates this assessment, not the retained dynamic tests.
    """

    scores: dict[str, Any]

    @property
    def mode(self) -> str:
        return self.scores["mode"]

    @property
    def score(self) -> float | int | None:
        return self.scores["score"]

    @property
    def dimensions(self) -> dict[str, Any]:
        return self.scores["dimensions"]

    def to_dict(self) -> dict[str, float | int | None]:
        return {"static_plus_dynamic" if self.mode == "combined" else "static": self.score}

    def __repr__(self) -> str:
        return f"Assessment({self.to_dict()!r})"


def _validate(value: Any, endpoint: str) -> dict[str, Any]:
    def invalid() -> None:
        raise AgentopiaError("The service returned an invalid score response.")

    if (not isinstance(value, dict) or value.get("schema_version") != "3.0"
            or value.get("scoring_version") != "2.3" or value.get("subject") != {"endpoint": endpoint}
            or value.get("dynamic_evidence_source") != "retained"):
        invalid()
    timestamp = value.get("assessed_at")
    try:
        if not isinstance(timestamp, str) or "T" not in timestamp:
            invalid()
        parsed = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            invalid()
    except (ValueError, TypeError):
        invalid()

    def score(v: Any) -> float | int | None:
        if v is None:
            return None
        if type(v) not in (int, float) or not math.isfinite(v) or not 0 <= v <= 100:
            invalid()
        return v

    try:
        mode = value["mode"]
        if mode not in ("static", "combined"):
            invalid()
        dimensions = {}
        for key in _DIMENSIONS:
            d = value["dimensions"][key]
            if d["dynamic_status"] not in _DYNAMIC:
                invalid()
            dimensions[key] = {"score": score(d["score"]), "dynamic_status": d["dynamic_status"]}
        overall = score(value["score"])
        dynamic = any(d["dynamic_status"] in ("partial", "available") for d in dimensions.values())
        if ((overall is not None and sum(d["score"] is not None for d in dimensions.values()) < 2)
                or (mode == "combined") != dynamic):
            invalid()
    except (KeyError, TypeError):
        invalid()
    return {"schema_version": "3.0", "scoring_version": "2.3", "subject": {"endpoint": endpoint},
            "assessed_at": timestamp, "dynamic_evidence_source": "retained", "mode": mode,
            "score": overall, "dimensions": dimensions}


def _retry_after(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        seconds = float(value)
        return max(0.0, seconds) if math.isfinite(seconds) else None
    except ValueError:
        try:
            return max(0.0, (parsedate_to_datetime(value) - datetime.now(timezone.utc)).total_seconds())
        except (ValueError, TypeError, OverflowError):
            return None


class AsyncAgentopia:
    """Reuse one client across asyncio tasks; max_concurrency bounds score requests.

    Use `async with AsyncAgentopia(...) as client` and `await client.assess(url)`.
    Calls the website's hosted scoring backend through its score-only API; both
    routes share the same calculation and retained dynamic evidence. SDK errors
    omit upstream response bodies.
    """

    def __init__(self, *, base_url: str = "https://agentopia.hanhanwu.com",
                 max_concurrency: int = 2, timeout: float = 150,
                 transport: httpx.AsyncBaseTransport | None = None):
        if type(max_concurrency) is not int or max_concurrency < 1:
            raise ValueError("max_concurrency must be a positive integer.")
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("Timeout must be positive finite seconds.")
        self._base_url = _url(base_url)
        self._timeout = timeout
        self._semaphore = asyncio.Semaphore(max_concurrency)
        self._http = httpx.AsyncClient(timeout=timeout, follow_redirects=False, transport=transport)

    async def __aenter__(self) -> AsyncAgentopia:
        return self

    async def __aexit__(self, *args: Any) -> None:
        await self.aclose()

    async def aclose(self) -> None:
        await self._http.aclose()

    async def assess(self, endpoint: str) -> Assessment:
        """Collect once and return the backend-selected score.

        No automatic retries: timeouts may mean collection already started. A 429
        exposes retry_after for the caller's retry policy. Cancellation propagates.
        """
        endpoint = _url(endpoint, endpoint=True)
        async with self._semaphore:
            try:
                body = await asyncio.wait_for(self._request_scores(endpoint), self._timeout)
            except (httpx.HTTPError, asyncio.TimeoutError):
                raise AgentopiaError("Assessment connection failed or timed out; submission was not retried.") from None
        return Assessment(_validate(body, endpoint))

    async def _request_scores(self, endpoint: str) -> Any:
        async with self._http.stream("POST", f"{self._base_url}/api/trust-score/v1/scores",
                                     json={"type": "mcp", "identifier": endpoint}) as response:
            if response.status_code == 429:
                raise RateLimitError(_retry_after(response.headers.get("Retry-After")))
            if response.status_code != 200:
                raise AgentopiaError("Assessment request failed.", status_code=response.status_code)
            if not response.headers.get("Content-Type", "").startswith("application/json"):
                raise AgentopiaError("The service did not return JSON.")
            raw = await _read(response)
        try:
            return json.loads(raw)
        except (ValueError, UnicodeError):
            raise AgentopiaError("The service returned invalid JSON.") from None


async def _read(response: httpx.Response) -> bytes:
    data = bytearray()
    async for chunk in response.aiter_bytes():
        data.extend(chunk)
        if len(data) > _MAX_RESPONSE:
            raise AgentopiaError("Response exceeded the size limit.")
    return bytes(data)
