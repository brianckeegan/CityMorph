#!/usr/bin/env bash
# Reruns the whole sensitivity analysis (about 1 hour on 4 cores; set JOBS to the number of cores).
#   bash analysis/sensitivity/run.sh            # everything
#   STAGES="A" bash analysis/sensitivity/run.sh # only the sweeps (A), the designs that need A (B) or the report (C)
# Needs Node 22 and, for the tables and plots, Python 3 with the packages in requirements.txt
# (the script makes a virtual environment in analysis/sensitivity/.venv if there is none).
set -euo pipefail
cd "$(dirname "$0")/../.."
HERE=analysis/sensitivity
JOBS=${JOBS:-4}
STAGES=${STAGES:-"A B C"}
CITIES=${CITIES:-"boulder tempe madison"}
TSX="npx --yes tsx@4"
SWEEP="$TSX $HERE/sweep.ts"
mkdir -p $HERE/out

if [ ! -d web/node_modules ]; then (cd web && npm ci); fi

python_bin() {
  if [ ! -x $HERE/.venv/bin/python ]; then
    (command -v uv >/dev/null && uv venv -q $HERE/.venv && uv pip install -q --python $HERE/.venv/bin/python -r $HERE/requirements.txt) \
      || (python3 -m venv $HERE/.venv && $HERE/.venv/bin/pip install -q -r $HERE/requirements.txt)
  fi
  echo $HERE/.venv/bin/python
}

if [[ " $STAGES " == *" A "* ]]; then
  : > $HERE/out/jobsA.txt
  # Biggest first (clean slate on the biggest city), so the cores stay busy to the end.
  for c in madison tempe boulder; do
    [[ " $CITIES " == *" $c "* ]] || continue
    for prof in optimistic_courtyard_city compact_low_carbon; do
      echo "$SWEEP --stage oat --city $c --plan clean --profile $prof" >> $HERE/out/jobsA.txt
    done
    echo "$SWEEP --stage morris --city $c --plan clean" >> $HERE/out/jobsA.txt
  done
  for c in $CITIES; do
    for prof in optimistic_courtyard_city compact_low_carbon safe_ground; do
      echo "$SWEEP --stage oat --city $c --plan repair --profile $prof" >> $HERE/out/jobsA.txt
    done
    for prof in optimistic_courtyard_city compact_low_carbon; do
      echo "$SWEEP --stage oat --city $c --plan growth --profile $prof" >> $HERE/out/jobsA.txt
    done
    echo "$SWEEP --stage morris --city $c --plan repair" >> $HERE/out/jobsA.txt
    for m in aggregation annealing gravity; do echo "$SWEEP --stage morris --city $c --plan growth --model $m" >> $HERE/out/jobsA.txt; done
    echo "$SWEEP --stage noise --city $c" >> $HERE/out/jobsA.txt
    echo "$SWEEP --stage gavg --city $c" >> $HERE/out/jobsA.txt
    echo "$SWEEP --stage transit --city $c" >> $HERE/out/jobsA.txt
  done
  # The street-layout settings change streets more than zones: sweep them again with the street-layout measure.
  for c in $CITIES; do
    for plan in clean growth; do
      for prof in optimistic_courtyard_city compact_low_carbon; do
        echo "$SWEEP --stage oat --city $c --plan $plan --profile $prof --only clean.pattern,clean.bearing,clean.irregularity,clean.blockHa,clean.arterial" >> $HERE/out/jobsA.txt
      done
    done
  done
  xargs -P "$JOBS" -I{} sh -c '{}' < $HERE/out/jobsA.txt
fi

if [[ " $STAGES " == *" B "* ]]; then
  PY=$(python_bin)
  # Pick the ~15 most influential settings per plan from the Morris screening, and the interacting pairs.
  $PY $HERE/analyze.py pick
  : > $HERE/out/jobsB.txt
  for c in $CITIES; do
    for plan in clean growth repair; do
      echo "$SWEEP --stage sobol --city $c --plan $plan --params $(paste -sd, $HERE/out/sobol_params_$plan.txt)" >> $HERE/out/jobsB.txt
    done
  done
  xargs -P "$JOBS" -I{} sh -c '{}' < $HERE/out/jobsB.txt
  $PY $HERE/analyze.py pairs-pick
  : > $HERE/out/jobsB2.txt
  for c in $CITIES; do
    for plan in repair clean growth; do
      echo "$SWEEP --stage pairs --city $c --plan $plan --tag x --pairs $(paste -sd, $HERE/out/pairs_$plan.txt)" >> $HERE/out/jobsB2.txt
    done
    for plan in repair clean growth; do
      echo "$SWEEP --stage sheets --city $c --plan $plan --params $(paste -sd, $HERE/out/sheets_$plan.txt)" >> $HERE/out/jobsB2.txt
    done
  done
  xargs -P "$JOBS" -I{} sh -c '{}' < $HERE/out/jobsB2.txt
fi

if [[ " $STAGES " == *" C "* ]]; then
  PY=$(python_bin)
  $PY $HERE/analyze.py report
fi
