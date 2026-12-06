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

See [trust_scores.ipynb](https://github.com/hanhanwu/Agentopia/blob/main/packages/python/examples/trust_scores.ipynb) for examples of getting scores for one endpoint or multiple endpoints concurrently.
