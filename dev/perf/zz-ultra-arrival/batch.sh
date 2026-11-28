#!/bin/sh
# One set of cold first-entry runs (fresh profile each): $1 = prefix (before/after), $2 = reps
P=$1; N=${2:-2}; D=dev/perf/zz-ultra-arrival
GM=http://127.0.0.51:30005; PL=http://127.0.0.52:30005
for i in $(seq 1 $N); do
  node dev/zz-arrival.mjs run --base $GM --user Gamemaster --to ZZ-ultra --mode switch --settle 30000 --ms 30000 --out $D/$P-gm-switch-$i.json --keeprec $D/$P-gm-switch-$i.rec.json --label $P-gm-switch-$i | head -12
  node dev/zz-arrival.mjs run --base $PL --user "Test Gracz 1" --to ZZ-ultra --mode switch --settle 30000 --ms 30000 --out $D/$P-p1-switch-$i.json --keeprec $D/$P-p1-switch-$i.rec.json --label $P-p1-switch-$i | head -12
done
node dev/zz-arrival.mjs admin --base $GM --user Gamemaster --js 'await game.scenes.getName("ZZ-ultra").activate(); await new Promise(r=>setTimeout(r,3000)); return game.scenes.active.name'
for who in gm p1; do
  if [ $who = gm ]; then B=$GM; U=Gamemaster; else B=$PL; U="Test Gracz 1"; fi
  node dev/zz-arrival.mjs run --base $B --user "$U" --to ZZ-ultra --mode login --ms 30000 --out $D/$P-$who-login-1.json --keeprec $D/$P-$who-login-1.rec.json --label $P-$who-login-1 | head -12
done
node dev/zz-arrival.mjs admin --base $GM --user Gamemaster --js 'await game.scenes.getName("Test pixel-vfx").activate(); await new Promise(r=>setTimeout(r,3000)); return game.scenes.active.name'
echo BATCH DONE
