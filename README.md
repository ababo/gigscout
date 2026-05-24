# GigScout

Chrome extension and backend for job discovery and extraction.

## Job extraction evaluation

Run the Ollama-based extraction quality eval from the repo root (requires a running Ollama instance and a config file):

```bash
npm run eval-extraction -s -- fixtures/job-extraction.json
```

The config path is resolved from the repo root or the `chrome/` package root. Use `-s` to suppress npm script noise and print only case scores.

Set `DEBUG=1` to log the prompt fingerprint and raw LLM output for each case to stderr:

```bash
DEBUG=1 npm run eval-extraction -s -- fixtures/job-extraction.json
```

Sampling and context options are defined in `ollama.params` in the fixture. With `DEBUG=1`, compare prompt fingerprints between runs to confirm the input is identical.
