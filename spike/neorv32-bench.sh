#!/usr/bin/env bash
# Phase 0 spike: time a large design (NEORV32 RISC-V SoC, ~23k lines of VHDL) on GHDL, native NVC and nvc-wasm.
#
#   NEORV32=/path/to/neorv32 NVC_NATIVE=/path/bin/nvc NVC_WASM=/path/bin/nvc NVC_WASM_LIB=/path/lib \
#     spike/neorv32-bench.sh [stop-time, default 160us] [engines, default "ghdl nvc-native nvc-wasm"]
#
# Each engine analyses every file into library neorv32, elaborates neorv32_tb and runs it to the stop time.
# Phases are timed separately; logs go to $OUT/<engine>/.
set -uo pipefail
STOP="${1:-160us}"
ENGINES="${2:-ghdl nvc-native nvc-wasm}"
NEORV32="${NEORV32:?set NEORV32 to a neorv32 checkout}"
OUT="${OUT:-$(mktemp -d /tmp/whdl-neorv32-XXXX)}"

FILES=$(sed "s#\$NEORV32_HOME#$NEORV32#" "$NEORV32/rtl/file_list_core.f")
for f in psram_model jtag_dmi_pkg sim_uart_rx xbus_gateway xbus_memory xbus_fmem neorv32_tb; do
  FILES="$FILES $NEORV32/sim/$f.vhd"
done

phase() { # name cmd...
  local name=$1; shift
  local t0 t1
  t0=$(date +%s.%N)
  "$@" >> "$LOG" 2>&1
  local rc=$?
  t1=$(date +%s.%N)
  printf '  %-10s %7.2f s  (exit %d)\n' "$name" "$(echo "$t1 - $t0" | bc)" "$rc"
  return $rc
}

for e in $ENGINES; do
  D="$OUT/$e"; mkdir -p "$D"; cd "$D"; LOG="$D/log.txt"; : > "$LOG"
  echo "== $e (stop $STOP)"
  case $e in
    ghdl)
      G="ghdl"; O="--std=08 --work=neorv32 --ieee=standard"
      phase analyse  $G -a $O $FILES &&
      phase elaborate $G -e $O neorv32_tb &&
      phase run      $G -r $O neorv32_tb --max-stack-alloc=0 --ieee-asserts=disable --assert-level=error --stop-time=$STOP ;;
    nvc-native|nvc-wasm)
      if [ $e = nvc-native ]; then N=("${NVC_NATIVE:-nvc}"); else N=(node "$NVC_WASM" -L "$NVC_WASM_LIB"); fi
      O="--std=2008 --work=neorv32 ${NVC_OPTS:-}"
      phase analyse  "${N[@]}" $O -a $FILES &&
      phase elaborate "${N[@]}" $O -e neorv32_tb &&
      phase run      "${N[@]}" $O -r neorv32_tb --ieee-warnings=off --exit-severity=error --stop-time=$STOP ;;
  esac
  echo "  last lines of log:"; grep -v '^\s*$' "$LOG" | grep -v 'NUMERIC_STD\|metavalue' | tail -4 | sed 's/^/    /'
done
echo "logs: $OUT"
