import asyncio
import copy
import json
import unittest
from unittest.mock import AsyncMock

import httpx

from agentopia import AgentopiaError, AsyncAgentopia, LLMConfig, RateLimitError


ENDPOINT = "https://example.com/mcp"
SECRET = "caller-secret-key"


def payload():
    dimension = {"score": 70, "dynamic_status": "unavailable"}
    mode = {"score": 70, "dimensions": {d: dict(dimension) for d in ("connection", "interaction", "security")}}
    return {"schema_version": "2.0", "scoring_version": "2.3", "subject": {"endpoint": ENDPOINT},
            "assessed_at": "2026-11-30T12:00:00.000Z", "dynamic_evidence_source": "retained",
            "modes": {"static": copy.deepcopy(mode), "combined": copy.deepcopy(mode)}}


def llm_config():
    return LLMConfig(api_key=SECRET, model="caller-model", base_url="https://provider.example/v1")


class SDKTests(unittest.IsolatedAsyncioTestCase):
    async def test_key_sent_only_to_caller_provider_and_numeric_scores_unchanged(self):
        calls = []

        def api(request):
            calls.append(request)
            self.assertEqual(request.url.path, "/api/trust-score/v1/scores")
            self.assertEqual(json.loads(request.content), {"type": "mcp", "identifier": ENDPOINT})
            self.assertNotIn(SECRET, str(request.headers))
            self.assertNotIn("Authorization", request.headers)
            return httpx.Response(200, json=payload(), headers={"Set-Cookie": "private-api-cookie=x"})

        def model(request):
            self.assertEqual(request.headers["Authorization"], f"Bearer {SECRET}")
            self.assertEqual(str(request.url), "https://provider.example/v1/chat/completions")
            self.assertNotIn("Cookie", request.headers)
            body = json.loads(request.content)
            self.assertEqual(body["model"], "caller-model")
            self.assertNotIn(ENDPOINT, json.dumps(body))
            return httpx.Response(200, json={"choices": [{"message": {"content": "Model interpretation."}}]})

        async with AsyncAgentopia(llm=llm_config(), transport=httpx.MockTransport(api),
                                 llm_transport=httpx.MockTransport(model)) as client:
            result = await client.assess(ENDPOINT, interpret=True)
            self.assertEqual(result.scores, payload())
            self.assertEqual(result.static["score"], 70)
            self.assertEqual(result.combined["score"], 70)
            self.assertEqual(result.interpretation, "Model interpretation.")
            await client.interpret(result)
        self.assertEqual(len(calls), 1, "Interpretation must not collect another assessment")
        self.assertNotIn(SECRET, repr(llm_config()))
        self.assertNotIn(SECRET, json.dumps(result.to_dict()))

    async def test_score_only_never_calls_any_model(self):
        model = AsyncMock(side_effect=AssertionError("Unexpected LLM call"))
        async with AsyncAgentopia(llm=llm_config(), transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload())),
                                 llm_transport=httpx.MockTransport(model)) as client:
            result = await client.assess(ENDPOINT)
            self.assertIsNone(result.interpretation)
            self.assertEqual(result.to_dict(), {"static": 70, "static_plus_dynamic": 70})
            self.assertEqual(repr(result), "Assessment({'static': 70, 'static_plus_dynamic': 70})")
        model.assert_not_called()

    async def test_missing_llm_rejected_before_collection(self):
        api = AsyncMock()
        async with AsyncAgentopia(transport=httpx.MockTransport(api)) as client:
            with self.assertRaises(ValueError):
                await client.assess(ENDPOINT, interpret=True)
        api.assert_not_called()

    async def test_failed_llm_preserves_scores_and_has_no_hosted_fallback(self):
        for response in (
            httpx.Response(401, text=SECRET), httpx.Response(200, json={}),
            httpx.Response(302, headers={"Location": "https://other.example"}),
            httpx.Response(200, text="bad json"),
        ):
            calls = []
            def model(request):
                calls.append(request)
                return response
            async with AsyncAgentopia(llm=llm_config(), transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload())),
                                     llm_transport=httpx.MockTransport(model)) as client:
                result = await client.assess(ENDPOINT, interpret=True)
            self.assertEqual(len(calls), 1)
            self.assertEqual(result.scores, payload())
            self.assertIsNone(result.interpretation)
            self.assertIn("scores are preserved", result.interpretation_error)
            self.assertNotIn(SECRET, result.interpretation_error)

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
            self.assertEqual((await client.assess(ENDPOINT)).static["score"], 70)

    async def test_model_timeout_and_cancellation_preserve_ownership(self):
        async def slow(_):
            await asyncio.sleep(10)
        async with AsyncAgentopia(llm=llm_config(), llm_timeout=0.01,
                                 transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload())),
                                 llm_transport=httpx.MockTransport(slow)) as client:
            result = await client.assess(ENDPOINT, interpret=True)
            self.assertEqual(result.static["score"], 70)
            self.assertIsNotNone(result.interpretation_error)
            task = asyncio.create_task(client.interpret(result))
            await asyncio.sleep(0)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

    async def test_unknown_fields_stripped_and_null_scores_preserved(self):
        data = payload()
        data["private"] = SECRET
        for mode in data["modes"].values():
            mode["score"] = None
            mode["dimensions"]["security"]["score"] = None
            mode["dimensions"]["connection"]["private"] = SECRET
        async with AsyncAgentopia(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=data))) as client:
            result = await client.assess(ENDPOINT)
        self.assertIsNone(result.static["score"])
        self.assertIsNone(result.combined["dimensions"]["security"]["score"])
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
            change(["modes", "static", "score"], True),
            change(["modes", "static", "score"], 101),
            change(["modes", "combined", "dimensions", "security", "dynamic_status"], "invented"),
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

    async def test_http_error_bodies_and_echoed_model_keys_are_not_exposed(self):
        async with AsyncAgentopia(transport=httpx.MockTransport(lambda _: httpx.Response(503, text=SECRET))) as client:
            with self.assertRaises(AgentopiaError) as caught:
                await client.assess(ENDPOINT)
            self.assertEqual(caught.exception.status_code, 503)
            self.assertNotIn(SECRET, str(caught.exception))
        async with AsyncAgentopia(llm=llm_config(), transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload())),
                                 llm_transport=httpx.MockTransport(lambda _: httpx.Response(200, json={
                                     "choices": [{"message": {"content": SECRET}}]}))) as client:
            result = await client.assess(ENDPOINT, interpret=True)
            self.assertNotIn(SECRET, result.interpretation)

    def test_configuration_validation(self):
        for key, model, base in (("", "m", "https://provider.example/v1"),
                                 ("key", "", "https://provider.example/v1"),
                                 ("key", "m", "http://provider.example/v1")):
            with self.assertRaises(ValueError):
                LLMConfig(api_key=key, model=model, base_url=base)
        self.assertNotIn(SECRET, repr(llm_config()))


if __name__ == "__main__":
    unittest.main()
