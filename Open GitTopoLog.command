#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="$HOME/.pyenv/shims:/opt/homebrew/bin:/usr/local/bin:$PATH"
mode=connected
port=8430
if [[ "$1" == "--demo" ]]; then
    mode=demo
    port=8431
fi
url="http://127.0.0.1:${GTL_PORT:-${ATC_PORT:-$port}}/"
ready() {
    curl --noproxy '*' --max-time 2 -fsD - -o /dev/null "$url" | grep -qi "^X-GTL-Mode: $mode"
}
if ready; then
    exec open "$url"
fi
(
    for attempt in {1..60}; do
        sleep 0.25
        if ready; then
            open "$url"
            break
        fi
    done
) &
exec python3 server.py "$@"
