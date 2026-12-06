import asyncio
import json
import unittest
from unittest.mock import AsyncMock

import httpx

from agentopia import AgentopiaError, AsyncAgentopia, RateLimitError


ENDPOINT = "https://example.com/mcp"
SECRET = "caller-secret-key"


def payload():
    dimension = {"score": 70, "dynamic_status": "unavailable"}
    mode = {"score": 70, "dimensions": {d: dict(dimension) for d in ("connection", "interaction", "security")}}
    return {"schema_version": "3.0", "scoring_version": "2.3", "subject": {"endpoint": ENDPOINT},
            "assessed_at": "2026-11-30T12:00:00.000Z", "dynamic_evidence_source": "retained",
            "mode": "static", **mode}


class SDKTests(unittest.IsolatedAsyncioTestCase):
    async def test_only_backend_selected_combined_score_including_zero_and_null(self):
        for score in (0, 71.8, None):
            data = payload()
            data.update(mode="combined", score=score)
            data["dimensions"]["connection"]["dynamic_status"] = "partial"
            async with AsyncAgentopia(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=data))) as client:
                result = await client.assess(ENDPOINT)
            self.assertEqual(result.mode, "combined")
            self.assertEqual(result.score, score)
            self.assertEqual(result.to_dict(), {"trust_score": score})
            self.assertFalse(hasattr(result, "static"))
            self.assertNotIn("modes", result.scores)

    async def test_assessment_uses_score_route_and_preserves_numeric_scores(self):
        calls = []

        def api(request):
            calls.append(request)
            self.assertEqual(str(request.url), "https://agentopia.hanhanwu.com/api/trust-score/v1/scores")
            self.assertEqual(json.loads(request.content), {"type": "mcp", "identifier": ENDPOINT})
            self.assertNotIn("Authorization", request.headers)
            return httpx.Response(200, json=payload())

        async with AsyncAgentopia(transport=httpx.MockTransport(api)) as client:
            result = await client.assess(ENDPOINT)
        self.assertEqual(len(calls), 1)
        self.assertEqual(result.scores, payload())
        self.assertEqual(result.to_dict(), {"trust_score": 70})
        self.assertEqual(repr(result), "Assessment({'trust_score': 70})")

    def test_configuration_validation(self):
        for timeout in (0, -1, float("inf"), float("nan")):
            with self.assertRaises(ValueError):
                AsyncAgentopia(timeout=timeout)
        for concurrency in (0, -1, True, 1.5):
            with self.assertRaises(ValueError):
                AsyncAgentopia(max_concurrency=concurrency)

    async def test_rate_limit_exposes_delay_and_never_retries(self):
        calls = []
        def api(request):
            calls.append(request)
            return httpx.Response(429, headers={"Retry-After": "3"}, text=SECRET)
        async with AsyncAgentopia(transport=httpx.MockTransport(api)) as client:
            with self.assertRaises(RateLimitError) as caught:
                await client.assess(ENDPOINT)
            self.assertEqual(caught.exception.retry_after, 3)
            self.assertEqual(caught.exception.status_code, 429)
            self.assertNotIn(SECRET, str(caught.exception))
        self.assertEqual(len(calls), 1)

    async def test_http_errors_and_timeouts_are_not_retried_or_leaked(self):
        for failure in (httpx.ReadTimeout(SECRET), httpx.ConnectError(SECRET)):
            api = AsyncMock(side_effect=failure)
            async with AsyncAgentopia(transport=httpx.MockTransport(api)) as client:
                with self.assertRaises(AgentopiaError) as caught:
                    await client.assess(ENDPOINT)
                self.assertNotIn(SECRET, str(caught.exception))
            self.assertEqual(api.call_count, 1)

    async def test_concurrency_is_bounded_and_cancelled_tasks_release_slots(self):
        active = peak = 0
        async def api(_request):
            nonlocal active, peak
            active += 1
            peak = max(peak, active)
            try:
                await asyncio.sleep(0.01)
                return httpx.Response(200, json=payload())
            finally:
                active -= 1
        async with AsyncAgentopia(max_concurrency=2, transport=httpx.MockTransport(api)) as client:
            results = await asyncio.gather(*(client.assess(ENDPOINT) for _ in range(7)))
            self.assertEqual(len(results), 7)
            self.assertEqual(peak, 2)
            task = asyncio.create_task(client.assess(ENDPOINT))
            await asyncio.sleep(0)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertEqual((await client.assess(ENDPOINT)).score, 70)

    async def test_unknown_fields_stripped_and_null_scores_preserved(self):
        data = payload()
        data["private"] = SECRET
        data["score"] = None
        data["dimensions"]["security"]["score"] = None
        data["dimensions"]["connection"]["private"] = SECRET
        async with AsyncAgentopia(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=data))) as client:
            result = await client.assess(ENDPOINT)
        self.assertIsNone(result.score)
        self.assertIsNone(result.dimensions["security"]["score"])
        self.assertNotIn(SECRET, json.dumps(result.to_dict()))

    async def test_invalid_scores_versions_identity_and_dates_rejected(self):
        def change(path, value):
            data = payload()
            target = data
            for part in path[:-1]:
                target = target[part]
            target[path[-1]] = value
            return data
        cases = [
            change(["subject", "endpoint"], "https://other.example/mcp"),
            change(["schema_version"], "old"), change(["scoring_version"], "old"),
            change(["assessed_at"], "yesterday"), change(["assessed_at"], "2026-11-30T12:00:00"),
            change(["score"], True),
            change(["score"], 101),
            change(["dimensions", "security", "dynamic_status"], "invented"),
        ]
        for data in cases:
            async with AsyncAgentopia(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=data))) as client:
                with self.assertRaises(AgentopiaError):
                    await client.assess(ENDPOINT)

    async def test_bounds_upstream_size_and_rejects_redirects(self):
        for response in (httpx.Response(200, json={"huge": "x" * 524288}),
                         httpx.Response(302, headers={"Location": "https://other.example"}),
                         httpx.Response(200, text="html")):
            api = AsyncMock(return_value=response)
            async with AsyncAgentopia(transport=httpx.MockTransport(api)) as client:
                with self.assertRaises(AgentopiaError):
                    await client.assess(ENDPOINT)
            self.assertEqual(api.call_count, 1)

    async def test_rejects_invalid_endpoint_before_network(self):
        api = AsyncMock()
        async with AsyncAgentopia(transport=httpx.MockTransport(api)) as client:
            for endpoint in ("http://example.com/mcp", "file:///tmp/file", "https://user:secret@example.com/mcp", "https://example.com/#secret"):
                with self.assertRaises(ValueError):
                    await client.assess(endpoint)
        api.assert_not_called()

    async def test_canonicalizes_endpoint_like_the_service_before_comparing_identity(self):
        def api(request):
            self.assertEqual(json.loads(request.content)["identifier"], "https://example.com/")
            data = payload()
            data["subject"]["endpoint"] = "https://example.com/"
            return httpx.Response(200, json=data)
        async with AsyncAgentopia(transport=httpx.MockTransport(api)) as client:
            result = await client.assess("https://EXAMPLE.COM:443")
        self.assertEqual(result.scores["subject"]["endpoint"], "https://example.com/")

    async def test_http_error_bodies_are_not_exposed(self):
        async with AsyncAgentopia(transport=httpx.MockTransport(lambda _: httpx.Response(503, text=SECRET))) as client:
            with self.assertRaises(AgentopiaError) as caught:
                await client.assess(ENDPOINT)
            self.assertEqual(caught.exception.status_code, 503)
            self.assertNotIn(SECRET, str(caught.exception))


if __name__ == "__main__":
    unittest.main()
