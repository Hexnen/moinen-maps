# Industrial Yard: czy mapa się przycina (2026-11-29)

Zgłoszenie właściciela: „mapa industrial yard się przycina przy oglądaniu jej. Jest tam deszcz, paralaksa, tile i zniszczenia”.

Oznaczenia: [Z] zmierzone na żywo, [T] testy node, [W] wniosek, niezweryfikowany.

## Warunki pomiaru

- Scena: kopia „Industrial Yard” ze świata właściciela (`Gy5KMdy6WFHrkdLi`, 561×1000, głębia MoGe-3, burza: deszcz 2, wiatr 2,
  chmury 2,1 z cieniami, soczewka kropel; zniszczenia 11 obiektów + floor-tile damage; 2 kafle AI (spodek, lej); 4 tokeny, w tym
  Białowłosa z paralaksą tokenu; ustawienia świata parallax/ai-gen jak u właściciela, światło kursora wł.). Skopiowana tylko do
  odczytu (LevelDB kopiowane do scratchpada) do świata testowego lane 5; inne światy nietknięte.
- Lane 5 (heavy slot), moinen-maps = worktree `main` f620422 (+ poprawki), moinens-map-parallax = worktree fbd0c02 (+ poprawka),
  moinens-ai-gen = folder główny (junction), invincible-plus-ultra = baza lane'ów (`C:\ipu-tactics`), moduły włączone jak u właściciela.
- Chrome headless (D3D11, RTX 3070 Ti), okno 2544×1345, DPR 1 (ekran właściciela: 2560×1440 @165 Hz), `framePacing=display`
  (165 kl./s; budżet 6,06 ms), na koniec z powrotem `even`.
- Czysta maszyna: Foundry właściciela (port 30000) był uruchomiony z 1 podłączonym klientem, ale jego proces miał < 0,5 % GPU 3D
  w próbkach (nie renderował). Jedna przeglądarka, jeden serwer lane. Tło GPU 3–20 % (inne aplikacje).
- Narzędzie: `dev/yard-bench.mjs` (nowe): realny ticker przy częstotliwości ekranu, liczy tylko NARYSOWANE klatki (prerender),
  CPU całego `Ticker.update`, GPU (timer query), czas każdego listenera, uploady tekstur, kompilacje shaderów, spadki sterty (GC),
  long-animation-frame ze skryptami; `set()` / `restore()` przełącza warstwy; `overlay()` rysuje wykres czasu klatek do filmów.
  Ruch: `pan` (canvas.pan co klatkę, pętla po mapie, zoom 1,6), `drag` (to samo przy 1,0), `zoom` (kółko co 120 ms), `idle`;
  dodatkowo prawdziwa mysz przez CDP (hover, przeciąganie prawym, kółko).

## Wynik: na czystej maszynie mapa się NIE przycina [Z]

Stan ustalony (rozgrzana strona, wszystkie warstwy włączone, 165 Hz):

| ruch | kl./s | odstęp klatek p50 / p99 / max | CPU p50 / p99 | GPU p50 / p99 | klatki opuszczone |
|---|---|---|---|---|---|
| idle 8 s | 165 | 6,1 / 6,2 / 6,3 ms | 0,8 / 1,2 ms | 1,65 / 2,0 ms | 0 |
| pan 10 s | 165 | 6,1 / 6,2 / 6,3 ms | 1,0 / 1,5 ms | 1,7 / 2,3 ms | 0 |
| zoom 8 s | 165 | 6,1 / 6,2 / 6,3 ms | 1,0 / 1,4 ms | 2,0 / 2,5 ms | 0 |
| drag 8 s | 165 | 6,1 / 6,2 / 6,3 ms | 1,0 / 1,4 ms | 1,7 / 2,1 ms | 0 |
| idle 45 s, pan 45 s | 165 | p99 6,2, max 6,7 / 12,1 ms | | | 0 |

- `even` (domyślne): równe 55 kl./s, każda klatka 18,2 ms (p99 18,3), bez skoków.
- Prawdziwa mysz (CDP): hover i kółko bez opuszczonych klatek; pierwsze wciśnięcie prawego przycisku raz dało klatkę 73 ms
  (`#document.onpointerdown` w foundry.mjs, rdzeń Foundry, za drugim razem już nie).
- Przypisanie warstw (każda wyłączona osobno, 6 s idle + 6 s pan): koszt wszystkich naszych warstw razem to ok. 0,3 ms CPU i
  0,1–0,2 ms GPU na klatkę; żadna warstwa nie powoduje opuszczonych klatek. Deszcz, paralaksa (mapa + kafle + drape zniszczeń +
  przesunięcie tokenów), światło kursora, grube żetony, paralaksa tokenu, efekty tokenu, zniszczenia: różnice w granicach szumu
  (CPU p50 0,6–0,8 ms, GPU p50 1,55–1,7 ms; „wszystko wył.” 0,5 ms / 1,55 ms).

## Co znalazłem i poprawiłem

1. **Zimne wejście: jedna klatka 36 ms** [Z]. Ok. 1 s po wejściu na scenę `gl-warm.mjs` (moinen-maps) adoptował w JEDNYM kroku
   rAF wszystkie gotowe programy (76 programów; 22–30 ms w jednym callbacku, LoAF 51–52 ms). Wystąpiło w 2 z 3 zimnych wejść.
   Poprawka: `scripts/gl-warm.mjs` – adopcja najwyżej `ADOPT_MS = 3` ms na krok, reszta w następnych klatkach (PIXI, które
   potrzebuje programu wcześniej, i tak dostaje go przez `hookGenerate`). Po: 0 z 3 zimnych wejść z długą klatką gl-warm,
   najgorsza klatka 18–24 ms. Wygląd bez zmian (te same programy, ta sama adopcja, tylko rozłożona).
2. **`game.settings.get` w każdej klatce** [Z]. Profil CPU: 21,7 ms/s (15 % całego CPU klatek) i ok. 7,5 MB/s śmieci szło na
   budowanie dokumentów ustawień:
   - ai-gen `token-parallax.mjs`: `drive()` czytane w `tick()` co klatkę (18,8 ms/s) – teraz w pamięci po `ready`, czyszczone w
     `onChange` ustawień paralaksy tokenu;
   - parallax `main.mjs` `syncTokens`: `get(S.tokens)` przed każdym renderem – teraz `tokensOn()` w pamięci, `onChange` czyści.
   Po: `settings.get` znika z profilu (< 0,1 ms/s), całe CPU tickera 139 → 125 ms/s, alokacje w spoczynku 15,2 → 9,0 MB/s
   (sampling heap profiler). Przełączanie na żywo sprawdzone: tokens wył./wł. (shifted 2 → 0 → 2), drive pointer → camera → pointer.
   Przy CPU spowolnionym 4× (słabszy komputer) A/B na rozgrzanej stronie NIE pokazał pewnej różnicy w opuszczonych klatkach
   (przed 2,6–10,6 %, po 3,2–11,8 %; szum większy niż zysk 0,1 ms/klatkę).
3. **Błąd przełączania `framePacing`** [Z]. Foundry woła `onChange` PRZED hookiem `clientSettingChanged`, który czyścił pamięć
   ustawień w `view-smooth.mjs`: zmiana trybu stosowała POPRZEDNI tryb. Przed: even → foundry → display dawało `maxFPS` 0 / 0 / 60
   (tryb „display” z capem PIXI 60 = nierówne 18/18/18/12 ms na 165 Hz, czyli właśnie „przycinanie”, aż do przeładowania sceny).
   Po: 0 / 60 / 0. Poprawka: `cache.delete("framePacing")` na początku `onChange`.

## Czego nie poprawiałem (nie nasze albo bez zysku)

- Rdzeń Foundry: `updateTimestamps` czatu (setInterval) 33–36 ms przy CPU 4× (ok. 9 ms normalnie) – okresowo jedna klatka;
  pierwsze `pointerdown` na planszy 71 ms.
- moinen-pixel-vfx `sequencer.mjs:run` raz 73 ms przy ładowaniu świata (przed wejściem na scenę).
- Chmury (`clouds.mjs` tick ok. 0,1 ms/klatkę), drape/tokeny parallax (0,04 ms), soczewka – to prawdziwa praca, w budżecie.

## Filmy

`dev/videos/yard-perf/before-cold.webm` i `after-cold.webm` (VP9, 1280 px, 30 kl./s, 16 s): zimne wejście + pętla pan przy
165 Hz, nakładka z odstępami narysowanych klatek (zielona linia 6,06 ms, czerwona 16,7 ms), kl./s, p95, % opuszczonych, CPU p50.
Nagranie screencastem samo kosztuje CPU (przy spowolnionym CPU zjada wynik), więc filmy są bez spowolnienia.

## Niezweryfikowane

- Aplikacja Foundry (Electron) właściciela na jego ekranie – mierzyłem headless Chrome na tym samym GPU i tej samej rozdzielczości.
  Jeśli u właściciela nadal się przycina [W]: sprawdzić `api.view.pacing()` (czy `maxFPS` pasuje do trybu; po zmianie trybu bez
  poprawki pomagało przeładowanie), obciążenie GPU przez inne aplikacje, długi log czatu (`updateTimestamps`).
- Gracz (nie GM) – nie mierzony; testy na DPR 2 – nie.
- invincible-plus-ultra z bazy lane'ów, nie z drzewa właściciela.

## Testy

- moinen-maps `node dev/run-all.mjs` – 151/151 OK (worktree); parallax `node dev/run-tests.mjs` – wszystkie OK; ai-gen
  `test-token-parallax*`, `test-token-coin`, `test-token-frame`, `test-parallax-core`, `test-parallax-fx`, `test-portrait-parallax` – OK.
