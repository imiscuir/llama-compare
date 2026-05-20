#!/bin/bash
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUTPUT_DIR="$DIR/results/output"
RESULTS_FILE="$DIR/results/benchmark-results.csv"
mkdir -p "$OUTPUT_DIR"

# Read model list from models.txt
MODELS=()
MODELS_FILE="$DIR/config/models.txt"
if [ -f "$MODELS_FILE" ]; then
  while IFS= read -r line; do
    stripped="${line%%#*}"
    stripped="${stripped//[[:space:]]/}"
    [ -n "$stripped" ] && MODELS+=("$stripped")
  done < "$MODELS_FILE"
fi

# Read prompts from prompts.txt
declare -A PROMPTS
PROMPT_KEYS=()
PROMPTS_FILE="$DIR/config/prompts.txt"
if [ -f "$PROMPTS_FILE" ]; then
  while IFS= read -r line; do
    stripped="${line%%#*}"
    stripped="${stripped#"${stripped%%[![:space:]]*}"}"
    stripped="${stripped%"${stripped##*[![:space:]]}"}"
    [ -z "$stripped" ] && continue
    key="${stripped%%:*}"
    text="${stripped#*: }"
    [ -n "$key" ] && [ -n "$text" ] && PROMPTS["$key"]="$text" && PROMPT_KEYS+=("$key")
  done < "$PROMPTS_FILE"
fi
# Always include "custom" (handled by the script, not the file)
PROMPT_KEYS+=("custom")

parse_verbose() {
 local label="$1"
 local exclude_prompt="$2"
 local line
 if [ "$exclude_prompt" = "noprompt" ]; then
   line=$(echo "$VERBOSE_OUT" | grep -i "$label" | grep -iv "prompt" | head -1)
 else
   line=$(echo "$VERBOSE_OUT" | grep -i "$label" | head -1)
 fi
 [ -z "$line" ] && { echo "N/A"; return; }

 # Handle "Xm Y.YYYs" format (minutes + seconds)
 if echo "$line" | grep -qE '[0-9.]+m[[:space:]]*[0-9.]+s'; then
   local min sec
   min=$(echo "$line" | sed -E 's/.*:[[:space:]]*([0-9.]+)m.*/\1/')
   sec=$(echo "$line" | sed -E 's/.*m[[:space:]]*([0-9.]+)s.*/\1/')
   [ -n "$min" ] && [ -n "$sec" ] && { echo "($min * 60 + $sec) * 1000" | bc -l 2>/dev/null || echo "N/A"; return; }
 fi

 local num unit
 num=$(echo "$line" | sed -E 's/.*:[[:space:]]*([0-9.]+).*/\1/')
 unit=$(echo "$line" | sed -E 's/.*:[[:space:]]*[0-9.]+([a-zA-Z]+).*/\1/')
 [ -z "$num" ] && { echo "N/A"; return; }
 case "$unit" in
  s)  echo "scale=6; $num * 1000" | bc -l 2>/dev/null || echo "$num * 1000" | bc ;;
  ms) echo "$num" ;;
  us|µs) echo "scale=6; $num / 1000" | bc -l 2>/dev/null || echo "0" ;;
  *)  echo "$num" ;;
 esac
}

row_verbose() {
 echo "$(parse_verbose 'eval count' noprompt),$(parse_verbose 'eval rate' noprompt),$(parse_verbose 'eval duration' noprompt),$(parse_verbose 'prompt eval count'),$(parse_verbose 'prompt eval rate'),$(parse_verbose 'prompt eval duration'),$(parse_verbose 'total duration'),$(parse_verbose 'load duration')"
}

PROMPT_KEY=""
CUSTOM_PROMPT=""
CUSTOM_MODELS=""
SELECTED_MODELS=()

usage() {
	local keys=""
	for k in "${PROMPT_KEYS[@]}"; do keys="$keys|$k"; done
	keys="${keys#|}"
	echo "Usage: $0 [--prompt <$keys>] [--models m1,m2,...] [--custom-prompt <text>]" >&2
	echo " If no --models specified, you'll be prompted to select models interactively" >&2
	echo " --custom-prompt sets --prompt custom automatically" >&2
}

# Main execution — only runs when script is executed (not sourced)
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then

RUN_ID=$(date +%Y%m%d_%H%M%S)

# Write CSV header if file is empty or doesn't exist
if [ ! -s "$RESULTS_FILE" ]; then
	{
		flock -x 200
		echo "run_id,date,time,model,prompt,status,duration,output_file,output_size,eval_count,eval_rate,eval_duration_ms,prompt_eval_count,prompt_eval_rate,prompt_eval_duration_ms,total_duration_ms,load_duration_ms" > "$RESULTS_FILE"
	} 200>"${RESULTS_FILE}.lock"
fi

# Parse args
while [ $# -gt 0 ]; do
 case "$1" in
 --prompt)
 [ $# -ge 2 ] || { echo "--prompt requires a value" >&2; usage; exit 1; }
 PROMPT_KEY="$2"; shift 2 ;;
 --custom-prompt)
 [ $# -ge 2 ] || { echo "--custom-prompt requires a value" >&2; usage; exit 1; }
 PROMPT_KEY="custom"
 CUSTOM_PROMPT="$2"
 shift 2 ;;
 --models)
 [ $# -ge 2 ] || { echo "--models requires a value" >&2; usage; exit 1; }
 CUSTOM_MODELS="$2"; shift 2 ;;
 -h|--help)
 usage; exit 0 ;;
 *)
 echo "Unknown option: $1" >&2; usage; exit 1 ;;
 esac
done

# Select prompt
if [ -z "$PROMPT_KEY" ]; then
 if [ -t 0 ]; then
 echo "Select a prompt:"
 i=1
 for key in "${PROMPT_KEYS[@]}"; do
 echo " $i) $key"
 i=$((i+1))
 done
 printf "Enter number [1-%d]: " ${#PROMPT_KEYS[@]}
 read sel
 if [[ "$sel" =~ ^[0-9]+$ ]] && [ "$sel" -ge 1 ] && [ "$sel" -le "${#PROMPT_KEYS[@]}" ]; then
  PROMPT_KEY="${PROMPT_KEYS[$((sel-1))]}"
 else
  echo "Invalid selection" >&2; exit 1
 fi
 else
 PROMPT_KEY="dir-compare"
 fi
fi

# If custom mode and no prompt text provided yet, ask interactively
if [ "$PROMPT_KEY" = "custom" ] && [ -z "$CUSTOM_PROMPT" ]; then
 printf "Type your custom prompt: "
 read -r CUSTOM_PROMPT
 [ -z "$CUSTOM_PROMPT" ] && { echo "Prompt cannot be empty" >&2; exit 1; }
fi

if [ "$PROMPT_KEY" = "custom" ]; then
  SELECTED_PROMPT="$CUSTOM_PROMPT"
else
  SELECTED_PROMPT="${PROMPTS[$PROMPT_KEY]}"
fi
[ -z "$SELECTED_PROMPT" ] && { echo "Unknown prompt key: $PROMPT_KEY" >&2; exit 1; }

# Model list
if [ -n "$CUSTOM_MODELS" ]; then
 IFS=',' read -r -a MODELS <<< "$CUSTOM_MODELS"
 SELECTED_MODELS=("${MODELS[@]}")
else
  if [ -t 0 ]; then
 echo "Available models:"
 i=1
 for model in "${MODELS[@]}"; do
 echo " $i) $model"
 i=$((i+1))
 done
 echo
 echo "Enter model numbers to test (space-separated), then press Enter:"
 echo "Example: 1 2 (to test models 1 and 2)"
 echo "Press Enter with no numbers to test all models"
 printf "Selection: "
 read -r selection
 if [ -n "$selection" ]; then
 for num in $selection; do
 if [[ "$num" =~ ^[0-9]+$ ]] && [ "$num" -ge 1 ] && [ "$num" -le "${#MODELS[@]}" ]; then
 SELECTED_MODELS+=("${MODELS[$((num-1))]}")
 else
 echo "⚠️ Invalid selection: $num (skipping)"
 fi
 done
 fi
 if [ ${#SELECTED_MODELS[@]} -eq 0 ]; then
 SELECTED_MODELS=("${MODELS[@]}")
 echo "📊 Using all ${#MODELS[@]} models"
 else
 echo "📊 Selected ${#SELECTED_MODELS[@]} models for testing"
 fi
else
 SELECTED_MODELS=("${MODELS[@]}")
 fi
fi

if [ ${#SELECTED_MODELS[@]} -eq 0 ]; then
  echo "Error: no models to benchmark." >&2
  echo "Create a models.txt file (one model per line) or use: --models model1,model2" >&2
  exit 1
fi

echo "▶ Using prompt: [$PROMPT_KEY] $SELECTED_PROMPT"
echo "📊 Will test ${#SELECTED_MODELS[@]} models"
echo

log_row() {
	local date_val time_val
	date_val=$(date -u +"%Y-%m-%d")
	time_val=$(date -u +"%H:%M:%S")
	{
		flock -x 200
		echo "$RUN_ID,$date_val,$time_val,$MODEL,$PROMPT_KEY,$STATUS,$DURATION,${OUTPUT_FILE#$DIR/},$OUTPUT_SIZE,$1" >> "$RESULTS_FILE"
	} 200>"${RESULTS_FILE}.lock"
}

for MODEL in "${SELECTED_MODELS[@]}"; do
 MODEL_TAG=$(echo "$MODEL" | tr '/:' '_')
 OUTPUT_FILE="$OUTPUT_DIR/${RUN_ID}_${MODEL_TAG}_${PROMPT_KEY}.txt"
 echo "📋 $MODEL | prompt: $PROMPT_KEY"

 if ! ollama list | awk '{print $1}' | grep -qx "$MODEL"; then
 echo "⚠️ Model $MODEL is not installed."
 if [ -t 0 ]; then
 printf "Download it now? [y/N]: "
 read -r response
 case "$response" in
 [Yy]*)
 echo "📥 Downloading $MODEL..."
 if ollama pull "$MODEL"; then
 echo "✅ Successfully downloaded $MODEL"
 else
 echo "❌ Failed to download $MODEL, skipping..."
 STATUS="download_failed"
 DURATION="0"
 RESPONSE="Failed to download model $MODEL"
 MODEL_TAG=$(echo "$MODEL" | tr '/:' '_')
 OUTPUT_FILE="$OUTPUT_DIR/${RUN_ID}_${MODEL_TAG}_${PROMPT_KEY}.txt"
 echo "$RESPONSE" > "$OUTPUT_FILE"
 OUTPUT_SIZE="0"
 log_row "N/A,N/A,N/A,N/A,N/A,N/A,N/A,N/A"
 echo "⚠️ $RESPONSE"
 echo
 continue
 fi
 ;;
 *)
 echo "⏭️ Skipping $MODEL"
 STATUS="skipped"
 DURATION="0"
 RESPONSE="Model $MODEL was skipped by user"
  MODEL_TAG=$(echo "$MODEL" | tr '/:' '_')
 OUTPUT_FILE="$OUTPUT_DIR/${RUN_ID}_${MODEL_TAG}_${PROMPT_KEY}.txt"
 echo "$RESPONSE" > "$OUTPUT_FILE"
 OUTPUT_SIZE="0"
 log_row "N/A,N/A,N/A,N/A,N/A,N/A,N/A,N/A"
 echo "⚠️ $RESPONSE"
 echo
 continue
 ;;
 esac
	else
  echo "   Run this first, then re-run:"
  echo "     ollama pull $MODEL"
  STATUS="skipped"
  DURATION="0"
  RESPONSE="Model $MODEL was skipped (not installed)"
  MODEL_TAG=$(echo "$MODEL" | tr '/:' '_')
  OUTPUT_FILE="$OUTPUT_DIR/${RUN_ID}_${MODEL_TAG}_${PROMPT_KEY}.txt"
  echo "$RESPONSE" > "$OUTPUT_FILE"
  OUTPUT_SIZE="0"
  log_row "N/A,N/A,N/A,N/A,N/A,N/A,N/A,N/A"
  echo "⚠️ $RESPONSE"
  echo
  continue
 fi
 fi

 echo "🚀 Warming up $MODEL..."
 ollama run "$MODEL" "Say hello." > /dev/null 2>&1 || true

 echo "🏁 Benchmarking $MODEL with prompt [$PROMPT_KEY]..."

 TEMP_OUT=$(mktemp)
 TEMP_ERR=$(mktemp)
 START_TIME=$(date +%s.%N)
 if printf "%s" "$SELECTED_PROMPT" | ollama run --verbose "$MODEL" > "$TEMP_OUT" 2> "$TEMP_ERR"; then
 STATUS="success"
 else
 STATUS="failure"
 fi
 END_TIME=$(date +%s.%N)
 DURATION=$(echo "$END_TIME - $START_TIME" | bc)

 RESPONSE=$(cat "$TEMP_OUT")
 VERBOSE_RAW=$(cat "$TEMP_ERR")

 # Sanitize both: strip ANSI CSI sequences, remove control chars
 ESC=$'\033'
 CLEANED=$(printf "%s" "$RESPONSE" \
 | sed -E "s/${ESC}\\[[0-9;?]*[ -\/]*[a-zA-Z]//g" \
 | tr -d '\r' \
 | tr -d '\000-\010\013\014\016-\037' )

 VERBOSE_OUT=$(printf "%s" "$VERBOSE_RAW" \
 | sed -E "s/${ESC}\\[[0-9;?]*[ -\/]*[a-zA-Z]//g" \
 | tr -d '\r' \
 | tr -d '\000-\010\013\014\016-\037' \
 | tr -cd '\11\12\15\40-\176' \
 | awk '{$1=$1;print}' )

 echo "$CLEANED" > "$OUTPUT_FILE"
 OUTPUT_SIZE=$(wc -c < "$OUTPUT_FILE")

 VERBOSE_ROW=$(row_verbose)
 log_row "$VERBOSE_ROW"

 rm -f "$TEMP_OUT" "$TEMP_ERR"

 echo "✅ Output saved to $OUTPUT_FILE"
 echo "⏱️ Duration: ${DURATION}s | Status: ${STATUS}"
 echo
done

echo "📊 Benchmark complete. Results logged in $RESULTS_FILE"
fi
