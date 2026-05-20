#!/bin/bash
PORT="${1:-8899}"
PIDFILE="/tmp/llama_serve.pid"
LOGFILE="/tmp/llama_serve.log"
DIR="$(cd "$(dirname "$0")" && pwd)"
URL="http://localhost:$PORT"

# --- ANSI colors (only in TTY) ---------------------------------------------

R='' G='' NC=''
has_tty() { [ -t 0 ] && [ -t 1 ]; }
if has_tty; then
  R='\e[1;31m'    # light red
  G='\e[1;32m'    # light green
  NC='\e[0m'
fi

# --- helpers ---------------------------------------------------------------

die() { echo -e "Error: $*" >&2; exit 1; }

print_link() {
  local url="$1" label="${2:-$1}"
  printf '\e]8;;%s\e\\%s\e]8;;\e\\\n' "$url" "$label"
}

check_status() {
  local pid="" running=0
  if [ -f "$PIDFILE" ]; then
    pid=$(cat "$PIDFILE" 2>/dev/null)
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      running=1
    else
      rm -f "$PIDFILE"
    fi
  fi
  echo "$running|$pid"
}

confirm() {
  echo -n "$1 [y/N] "
  read -r ans
  [[ "$ans" =~ ^[Yy] ]]
}

start_server() {
  if command -v ss &>/dev/null; then
    local port_pid
    port_pid=$(ss -tlnp sport = :"$PORT" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | head -1)
    if [ -n "$port_pid" ]; then
      die "Port $PORT is already in use by PID $port_pid."
    fi
  fi

  cd "$DIR" || die "Cannot cd to $DIR"
  python3 server.py "$PORT" &>"$LOGFILE" &
  local new_pid=$!
  echo "$new_pid" > "$PIDFILE"
  sleep 1

  if ! kill -0 "$new_pid" 2>/dev/null; then
    rm -f "$PIDFILE"
    die "Server failed to start. Check $LOGFILE"
  fi

  echo -e "Server started (PID ${G}$new_pid${NC})"
  print_link "$URL"
}

stop_server() {
  local pid="$1"
  kill "$pid" 2>/dev/null
  sleep 1

  if ! kill -0 "$pid" 2>/dev/null; then
    echo "Server stopped."
    rm -f "$PIDFILE"
    return 0
  fi

  if confirm "Server (PID $pid) did not stop gracefully. Force kill?"; then
    kill -9 "$pid" 2>/dev/null
    sleep 0.5
    if kill -0 "$pid" 2>/dev/null; then
      echo "Could not kill PID $pid even with SIGKILL. Check manually." >&2
      return 1
    else
      echo "Server (PID $pid) force-killed."
      rm -f "$PIDFILE"
      return 0
    fi
  fi
  return 1
}

# --- Entry point -----------------------------------------------------------

IFS='|' read -r running pid <<< "$(check_status)"

if ! has_tty; then
  if [ "$running" -eq 1 ]; then
    echo "Server: RUNNING on $URL (PID $pid)"
  else
    echo "Server: STOPPED"
  fi
  exit 0
fi

if [ "$running" -eq 1 ]; then
  echo -e "${G}RUNNING${NC} (PID $pid)"
  echo ""
  print_link "$URL"
  echo ""
  echo "(1) Stop the server"
  echo "(2) Restart server"
  echo "(3) Exit"
  echo ""
  echo -n "Choose an option: "
  read -r choice
  case "$choice" in
    1) stop_server "$pid" ;;
    2)
      if stop_server "$pid"; then
        echo ""
        start_server
      fi
      ;;
    3) exit 0 ;;
    *) echo "Invalid option." ;;
  esac
else
  echo -e "${R}STOPPED${NC}"
  echo ""
  echo "(1) Start the server"
  echo "(2) Exit"
  echo ""
  echo -n "Choose an option: "
  read -r choice
  case "$choice" in
    1) start_server ;;
    2) exit 0 ;;
    *) echo "Invalid option." ;;
  esac
fi
