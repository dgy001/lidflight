#!/bin/zsh
set -e

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "需要先安装 Node.js。"
  read -k 1 "?按任意键退出…"
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "首次启动：安装本地游戏依赖…"
  npm install
fi

echo "构建 3D 飞行场景与传感器桥…"
npm run build
npm run sensor:build

echo ""
echo "启动内置传感器；数据只发往 127.0.0.1，不会离开这台 Mac。"
echo ""

service_label="local.lidflight.bridge"
runtime_dir="$HOME/Library/Application Support/LidFlight"
stdout_log="$runtime_dir/lidflight.stdout.log"
stderr_log="$runtime_dir/lidflight.stderr.log"
node_path="$(command -v node)"

# launchd cannot inherit Codex's permission to read ~/Documents. Keep a small,
# self-contained runtime copy under Application Support, which it may access.
mkdir -p "$runtime_dir/bin" "$runtime_dir/dist" "$runtime_dir/node_modules/ws" "$runtime_dir/scripts"
rsync -a dist/ "$runtime_dir/dist/"
rsync -a node_modules/ws/ "$runtime_dir/node_modules/ws/"
install -m 755 bin/macmotion "$runtime_dir/bin/macmotion"
install -m 755 scripts/lidflight-service.command "$runtime_dir/scripts/lidflight-service.command"
install -m 644 server.mjs package.json "$runtime_dir/"

launchctl remove "$service_label" >/dev/null 2>&1 || true
launchctl submit \
  -l "$service_label" \
  -o "$stdout_log" \
  -e "$stderr_log" \
  -- "$runtime_dir/scripts/lidflight-service.command" "$node_path"

for attempt in {1..25}; do
  if curl -fsS --max-time 1 http://127.0.0.1:43177/ >/dev/null 2>&1; then
    open http://127.0.0.1:43177/
    echo "LID//FLIGHT 已在后台运行，可关闭此窗口。"
    exit 0
  fi
  sleep 0.2
done

echo "启动失败，请查看：$stderr_log"
exit 1
