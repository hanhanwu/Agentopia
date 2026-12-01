import ast
import contextlib
import io
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

import httpx
import nbformat
from IPython.core.inputtransformer2 import TransformerManager

from agentopia import AsyncAgentopia
from test_client import ENDPOINT, SECRET, payload


NOTEBOOK = Path(__file__).parents[1] / "examples/trust_scores.ipynb"


class NotebookTests(unittest.IsolatedAsyncioTestCase):
    async def test_notebook_executes_with_caller_configuration_and_mock_services(self):
        notebook = nbformat.read(NOTEBOOK, as_version=4)
        nbformat.validate(notebook)
        self.assertEqual(sum(cell.cell_type == 'code' for cell in notebook.cells), 3)
        calls = []
        model_calls = []

        def api(request):
            calls.append(request)
            self.assertNotIn(SECRET, request.content.decode())
            data = payload()
            data['subject']['endpoint'] = json.loads(request.content)['identifier']
            return httpx.Response(200, json=data)

        def model(request):
            model_calls.append(request)
            self.assertEqual(request.headers["Authorization"], f"Bearer {SECRET}")
            return httpx.Response(200, json={"choices": [{"message": {"content": "Caller model interpretation."}}]})

        def client(**kwargs):
            return AsyncAgentopia(**kwargs, transport=httpx.MockTransport(api), llm_transport=httpx.MockTransport(model))

        namespace = {}
        transformer = TransformerManager()
        with patch.dict(os.environ, {"LLM_API_KEY": SECRET, "LLM_MODEL": "caller-model",
                                     "LLM_BASE_URL": "https://provider.example/v1", "MCP_ENDPOINT": ENDPOINT}), \
                patch("IPython.display.display") as display, contextlib.redirect_stdout(io.StringIO()):
            for cell in notebook.cells:
                if cell.cell_type != "code":
                    continue
                source = transformer.transform_cell(cell.source)
                compiled = compile(source, str(NOTEBOOK), "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
                awaited = eval(compiled, namespace)
                if awaited is not None:
                    await awaited
                if "llm = LLMConfig" in cell.source:
                    namespace["AsyncAgentopia"] = client
        self.assertEqual(namespace["result"].to_dict(), {"static": 70, "static_plus_dynamic": 70})
        self.assertEqual(display.call_args_list[0].args[0], {"static": 70, "static_plus_dynamic": 70})
        self.assertEqual(model_calls, [])
        self.assertEqual(len(calls), len(namespace["endpoints"]) + 1)
        self.assertEqual(len(namespace['results']), 7)
        self.assertTrue(all(not isinstance(result, Exception) for result in namespace['results']))


if __name__ == "__main__":
    unittest.main()
