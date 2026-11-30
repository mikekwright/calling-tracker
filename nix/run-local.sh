# shellcheck shell=bash
# Calling Tracker on this machine: a private Postgres with the invented sample
# ward, and no sign-in. Started by `nix run` (see flake.nix), which puts
# PostgreSQL on PATH, sets CALLING_TRACKER_BIN and runs this with `set -euo pipefail`.

usage() {
  cat <<'EOF'
Usage: nix run [. -- --reset]

Starts Calling Tracker at http://127.0.0.1:$PORT (default 3000) with sample
data and no sign-in, on a private Postgres kept in
${XDG_STATE_HOME:-$HOME/.local/state}/calling-tracker/pg.

  --reset   delete that database first and start again from the sample ward
EOF
}

reset=0
for arg in "$@"; do
  case "$arg" in
    --reset) reset=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [ "$(id -u)" = 0 ]; then
  echo "PostgreSQL will not run as root. Run this as an ordinary user." >&2
  exit 1
fi

: "${HOME:?HOME is not set}"
state="${XDG_STATE_HOME:-$HOME/.local/state}/calling-tracker"
pgdata="$state/pg"
port="${PORT:-3000}"
db=calling_tracker
major="$(postgres --version | sed -E 's/^[^0-9]*([0-9]+).*/\1/')"

# The socket lives in the data directory, and socket paths are short (about 100 bytes).
if [ "$(printf '%s' "$pgdata/.s.PGSQL.5432" | wc -c)" -gt 100 ]; then
  echo "The path $pgdata is too long for a Postgres socket. Set XDG_STATE_HOME to a shorter folder." >&2
  exit 1
fi

# A server already using the data directory belongs to another `nix run`, or to
# one that was killed before it could tidy up. Leave it alone and say so.
if [ -f "$pgdata/postmaster.pid" ] && pg_ctl -D "$pgdata" status >/dev/null 2>&1; then
  pid="$(head -n 1 "$pgdata/postmaster.pid")"
  echo "Postgres is already running in $pgdata (process $pid)." >&2
  echo "Close the other Calling Tracker first, or stop a leftover one with: kill $pid" >&2
  exit 1
fi

if [ "$reset" = 1 ] && [ -d "$pgdata" ]; then
  echo "Deleting $pgdata"
  rm -rf -- "$pgdata"
fi

if [ ! -f "$pgdata/PG_VERSION" ]; then
  mkdir -p "$state"
  # Fixed settings, so the result does not depend on this machine's locale.
  initdb -D "$pgdata" -U "$db" --auth=trust --encoding=UTF8 --locale=C \
    --locale-provider=icu --icu-locale=en --no-instructions >/dev/null
  echo "include = 'calling-tracker.conf'" >>"$pgdata/postgresql.conf"
elif [ "$(cat "$pgdata/PG_VERSION")" != "$major" ]; then
  echo "$pgdata was created by PostgreSQL $(cat "$pgdata/PG_VERSION"); this is PostgreSQL $major." >&2
  echo "It only holds sample data. Start again with: nix run . -- --reset" >&2
  exit 1
fi

# A unix socket inside the (owner-only) data directory and no TCP port at all.
# Trust authentication is safe here for that reason: only this user can reach it.
cat >"$pgdata/calling-tracker.conf" <<EOF
listen_addresses = ''
unix_socket_directories = '${pgdata//\'/\'\'}'
unix_socket_permissions = 0700
EOF

app_pid=""
cleanup() {
  trap - EXIT INT TERM HUP
  if [ -n "$app_pid" ]; then
    kill "$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  if pg_ctl -D "$pgdata" -m fast -w stop >/dev/null 2>&1; then
    echo "Postgres stopped."
  else
    echo "Postgres did not stop cleanly; see $pgdata/postgres.log" >&2
  fi
}

if ! pg_ctl -D "$pgdata" -l "$pgdata/postgres.log" -w -t 60 start >/dev/null; then
  echo "Postgres did not start. The end of $pgdata/postgres.log:" >&2
  tail -n 20 "$pgdata/postgres.log" >&2 || true
  exit 1
fi
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

if [ "$(psql -h "$pgdata" -U "$db" -d postgres -Atqc "select 1 from pg_database where datname = '$db'")" != 1 ]; then
  createdb -h "$pgdata" -U "$db" "$db"
fi

# Percent-encode the socket folder so any path works inside a connection URL.
urlencode() {
  local LC_ALL=C s="$1" out="" c i
  for ((i = 0; i < ${#s}; i++)); do
    c="${s:i:1}"
    case "$c" in
      [a-zA-Z0-9._~/-]) out+="$c" ;;
      *) out+="$(printf '%%%02X' "'$c")" ;;
    esac
  done
  printf '%s' "$out"
}

DATABASE_URL="postgres://$db@localhost/$db?host=$(urlencode "$pgdata")"
export DATABASE_URL
export SEED=1
export AUTH_MODE=dev
export ALLOW_DEV_AUTH_FOR_LOCAL_DEMO=1
export PORT="$port"
export HOSTNAME=127.0.0.1

cat <<EOF

Calling Tracker, local demo
  Open      http://127.0.0.1:$port
  Database  $pgdata (PostgreSQL $major, unix socket only)
  Stop      Ctrl-C

  TEST DATA, NO SIGN-IN: everyone who can reach this port is an admin.
  It listens on 127.0.0.1 only. Do not expose it to a network.

EOF

"$CALLING_TRACKER_BIN" &
app_pid=$!
wait "$app_pid"
