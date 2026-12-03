# BEHAVIOR // ALPHA

A FastAPI app that runs a 3-agent Claude pipeline to audit the *reasoning* behind a financial or business decision — not whether to buy or sell.

Describe a decision in plain language, and three agents look at it from different angles:

1. **Prospect Theory Analyst** — reads how the decision is framed: what's the reference point, is this a gains or losses mindset.
2. **Bias Detective** — scans the decision for cognitive traps (sunk cost, anchoring, overconfidence, etc.) visible in the user's own wording.
3. **Risk Arbiter** — reads both reports and scores the decision from SOUND_PROCESS to RED_FLAG on a rationality-vs-emotion scale.

Agents 1 and 2 run concurrently; Agent 3 runs after both finish and streams its verdict back to the page.

## Stack

FastAPI, Anthropic Claude (`claude-opus-5-5` by default, configurable via `BEHAVIOR_ALPHA_MODEL`), vanilla JS frontend, SQLite for history.

## Run locally

```bash
pip install -r requirements.txt
cp .env.example .env   # add your ANTHROPIC_API_KEY
python -m uvicorn main:app --port 8000
```

Open http://localhost:8000.

## Project layout

- `main.py` — FastAPI routes, streaming response
- `agents.py` — the 3-agent pipeline, prompts, verdict logic
- `case_studies.py` — example decisions you can load
- `database.py` — SQLite storage for past audits
- `static/` — frontend (HTML/CSS/JS)
