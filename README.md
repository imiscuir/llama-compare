# Llama Compare

Compare how different AI models respond to the same prompts.
Measures speed, output quality, and performance stats.

Based on Walter Deane's [Local Benchmarking Setup for LLMs](https://github.com/walterdeane/blog-drafts/tree/main/blogs/002_local_benchmarking_setup_for_llms) — extended with automatic model discovery, separated configuration files, custom prompt support, a web dashboard, and live streaming results.

## What's in this folder

| File | What it does |
|------|-------------|
| `llama_compare.sh` | Runs benchmarks. Sends prompts to models and records results. |
| `update_models.sh` | Scans installed Ollama models and updates `config/models.txt`. |
| `benchmark-results.csv` | Results file. Created automatically when you run the script. |
| `index.html` | Dashboard. Opens in your browser to see charts and compare outputs. |
| `start.sh` | Interactive launcher — starts/stops the web server with a clickable link. |
| `output/` | Folder where each model's response is saved as a `.txt` file. |

## Requirements

- Linux
- Python 3
- [Ollama](https://ollama.com) installed and running
- At least one model pulled (`ollama pull gemma3:4b` for example)

## How to use

### 1. Start the server

```bash
./start.sh
```

Shows the server status and a clickable link. Choose an option to start, stop, or restart the server.

### 2. Run benchmarks (via the web UI)

With the server running, open **http://localhost:8899/run.html** in your browser. Use the **Run** page to pick a prompt, select models, and run a benchmark — results stream live into the dashboard.

### 3. View and compare

Open **http://localhost:8899/index.html** (the dashboard):

- Summary cards show how many runs, success rate, etc.
- Charts show average duration per model, success/fail ratio, and token speed
- Each run (one execution) is a collapsible row — click to expand
- Click **View** to see the full model response
- Check 2+ boxes from the same run + same prompt, then click **Compare Selected** to see outputs side by side

### 4. Run benchmarks (command line)

You can also run benchmarks directly without the web UI:

```bash
./llama_compare.sh
```

It shows a menu to pick a prompt and select models. Or skip the menu:

```bash
./llama_compare.sh --prompt dir-compare --models gemma3:4b,qwen2.5:7b
```

Prompts and models are configured via `config/prompts.txt` and `config/models.txt` — edit these files to add your own prompts or models.

Results from both methods save to the same CSV file, so the dashboard picks them up either way.

## How it works

The script sends each prompt to every selected model using Ollama. It records:

- **Wall-clock time** — how long it took (timed with `date`)
- **Performance stats** — from Ollama's `--verbose` mode:
  - `eval_count` — how many tokens the model generated
  - `eval_rate` — generation speed (tokens per second)
  - `eval_duration` — how long generation took (in milliseconds)
  - `prompt_eval_count` — how many tokens were in the prompt
  - `prompt_eval_rate` — prompt processing speed
  - `prompt_eval_duration` — how long prompt processing took
  - `total_duration` — total time from Ollama's perspective
  - `load_duration` — how long it took to load the model

Each run gets a unique ID (`run_id`) based on the date and time you ran it.

All results are saved in `benchmark-results.csv`. Each row is one model × one prompt combination.

The output files in `output/` contain the raw model response (just the text, no timestamps or performance data).

## The CSV file

If you open `benchmark-results.csv` in a spreadsheet app like LibreOffice Calc or Excel:

- Each row is one test result
- Columns are: run_id, date, time, model, prompt, status, duration, output_file, and the 8 performance stats
- The file grows with every run — it never overwrites old data

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `ollama: command not found` | Install Ollama from https://ollama.com |
| `Error: model not found` | Run `ollama pull <model-name>` first |
| Dashboard shows no data | Make sure you ran `llama_compare.sh` at least once |
| Dashboard won't open | Run `./start.sh` to start the server |
| Dashboard shows wrong numbers | The page auto-loads CSV data; try refreshing |

## Tips

- Run the same prompt on different models to compare speed and quality
- Run the same model on different prompts to see where it struggles
- Use `--prompt` and `--models` for automation or repeated tests
- Results accumulate in the CSV — delete it if you want a fresh start
