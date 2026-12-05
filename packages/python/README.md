# Agentopia Trust SDK

Async Python client for Agentopia's hosted MCP trust scores. One assessment returns
Static + Dynamic when dynamic evidence is available, otherwise Static. Requires Python 3.10 or later and internet access.

## Installation

Install from PyPI without cloning the repository:

```bash
python -m pip install agentopia-trust-sdk
```

For Jupyter or VS Code notebooks, install the notebook dependencies in the same
Python environment as your notebook kernel:

```bash
python -m pip install "agentopia-trust-sdk[notebook]"
```

## Get scores

See [trust_scores.ipynb](https://github.com/hanhanwu/Agentopia/blob/main/packages/python/examples/trust_scores.ipynb) for examples of getting scores
for one endpoint or multiple endpoints concurrently.

`result.to_dict()` returns one key: `{"static_plus_dynamic": 73.1}` or
`{"static": 75.5}` (illustrative values). `result.mode`, `result.score` and
`result.dimensions` expose the backend-selected result; `result.scores` includes
its validated metadata. Zero is valid; unavailable scores remain `None`.

Version 0.3.0 requires backend response schema `3.0`; it removes the previous
`result.static` and `result.combined` accessors. The website and both SDKs share
the same backend selection rule and V2.3 scoring calculation. Deploy the matching
backend before using this SDK version.
