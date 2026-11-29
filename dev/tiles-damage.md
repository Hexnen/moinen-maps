# Zniszczenia na kaflach (2026-11-29)

Prośba właściciela: „zniszczenia na tile'ach? chyba że są overhead to wtedy nie”.

Oznaczenia: **[Z]** sprawdzone na żywo (lane 20, chrome-headless-shell, RTX 3070 Ti), **[T]** test node, **[W]** wniosek, niezmierzony.

## Przed i po

| | przed | po |
|---|---|---|
| Kafel na podłodze (wysokość 0) | warstwa zniszczeń (sortLayer 247) leżała POD kaflem (500): krater, rysy, spalenizna pod kaflem niewidoczne, krater widać tylko poza brzegiem kafla [Z] | kafel podłogowy rysuje się pod zniszczeniami: rysy i spalenizna leżą na nim, krater tnie kafel tak jak tło, odłamki i płyty są kawałkami kafla [Z] |
| Kafel nad głową (wysokość > 0, np. dach 20) | zakrywa szkodę | bez zmian: nietknięty, nadal zakrywa szkodę [Z] |
| Paralaksa (moinens-map-parallax) | — | szkoda na kaflu jedzie z kaflem: łata mapy (gumka) na kaflu vs sam kafel, poza środkiem ekranu przy zoomie 1,4: średnio 1,1–1,6 poziomu różnicy [Z] |
| Gracz (Test Gracz 1) | — | ten sam obraz co MG (różnica 0,07 % pikseli: animowane iskry), MG piecze, gracz bierze opublikowany composite [Z] |

## Jak to działa (`scripts/destruction/floor-tiles.mjs`)

- **Kafel podłogowy** = wysokość ≤ 0 (wysokość warstwy zniszczeń), nieukryty, nie wideo, alfa > 0, na oglądanym poziomie.
  Ta sama granica co „uniesiony” w paralaksie (`tiles.mjs isRaised`).
- **Kolejność:** siatka kafla podłogowego dostaje `sortLayer` 246 (nad wodą 240 i drogami 245, pod zniszczeniami 247). Hook
  `refreshTile` (Foundry ustawia 500 przy każdym odświeżeniu stanu). Kafel uniesiony, ukryty, wideo, podgląd przeciągania: 500 jak dotąd.
- **Źródło:** mapa, z której wycinane są szkody (`source.mjs sceneMap`), to tło + kafle podłogowe w kolejności Foundry
  (położenie, skala, odbicie, obrót z siatki kafla, alfa z dokumentu). Woda zalania bierze kolory też z kafli.
- **Klucz:** `groundKey()` = ścieżka tła + podpis kafli podłogowych (id, obraz, x, y, rozmiar, obrót, alfa, wysokość, sort, ustawienia
  tekstury; bez flag). Bez kafli podłogowych klucz = dawna ścieżka tła, więc sceny bez nich niczego nie pieką od nowa [T].
- **Zmiana kafla** (dodany, usunięty, przesunięty, podniesiony, ukryty, nowy obraz): 150 ms po zmianie (i po wczytaniu obrazu, max 5 s)
  scena piecze się na nowo; na małej scenie ~0,26 s od edycji do nowego obrazu, pieczenie 70 ms [Z].
- **Łaty mapy** (późniejszy pociąg na starej szkodzie, gumka, łata drżenia zawalenia): `MaskedPatch` kładzie na tło kafle podłogowe
  (osobny przebieg na kafel, przycięty do obrazu kafla, z jego alfą i tintem). Po zmianie kafla łaty biorą kafle od nowa od razu,
  a statyczny cache rysuje się od nowa.
- Bez nowych ustawień i tekstów (en / pl bez zmian).

## Wydajność [Z] (lane 20, 1600×900, DPR 1, paralaksa wył. na czas pomiaru, żeby jej filtr kafli nie zagłuszał)

- Klatka w spoczynku, 200 dodatkowych kafli nachodzących na szkody, zoom 0,45, `H.perf(240)` ×3 naprzemiennie: kafle uniesione
  (stary układ) CPU 0,1–0,2 ms / GPU 0,27–0,68 ms / 15–20 wywołań rysowania; te same kafle na podłodze CPU 0,2 / GPU 0,28–0,35 / 18–20.
  Bez cache (łaty rysowane na żywo co klatkę): 35 → 40 wywołań, GPU 0,27–0,28 w obu. **Dodatek na klatkę: w szumie (≤ 0,1 ms).**
- Próbkowanie mapy sceny (raz na pieczenie, 561×1000 px sztuki): 3,3 ms z 1 kaflem podłogowym, 4,9 ms z 201.
- Zimne pierwsze odtworzenie (przeładowana strona, pierwszy wybuch na kaflu, 300 klatek po 165 Hz): najgorsze klatki to start
  wejścia (`display.tick` 5–10 ms) i w obu drzewach jednakowo; `MaskedPatch.render` z 201 kaflami podłogowymi ≤ 1,4 ms w klatce
  (przed zmianą 0,8 ms bez kafli). Pojedyncze 130–630 ms to łączenie shaderów (`getProgramParameter`) — występują też na drzewie
  bazowym (408 ms, 134 ms), nie z tej zmiany. Budżet 6,06 ms był przekraczany przez start wejścia już przed zmianą.
- Po pierwszej próbie lista kafli z prostokątami jest wspólna dla wszystkich łat (pamięć na `floorRev`): przy 200 kaflach każda łata
  liczyła je sama (~2 ms na łatę).

## Testy

- `node dev/destruction-floor-tiles.test.mjs` — 36 sprawdzeń (PURE, KEY, ORDER, DRAW, WIRING).
- `node dev/run-all.mjs` (drzewo główne): 153/153, bez błędów.
- parallax `node dev/run-tests.mjs` — bez zmian w kodzie paralaksy.

## Film

`dev/videos/tiles-damage/tiles-damage.webm` (VP9, 35 s, 1920×1080 z 1600×900, rozdziały w `.chapters.txt`) + `tiles-damage_strip.jpg`:
scena testowa (industrial-yard + głębia, paralaksa wł.), kafel podłogowy (wnętrze magazynu, wys. 0) i ten sam obraz jako dach
(wys. 20): krater przez brzeg kafla, rysy i spalenizna na kaflu, krater pod dachem (niewidoczny, dach nietknięty), ruch kamery
(szkoda jedzie z kaflem), zbliżenie.

## Nie sprawdzone

- GTX 1080 / inne GPU, DPR 2, duże sceny (ZZ-ultra) z wieloma kaflami podłogowymi: czas pełnego pieczenia po zmianie kafla.
- Gracz połączony W TRAKCIE zmiany kafla przez MG (sprawdzony gracz dołączający po).
- Wiele poziomów (v14 levels) z kaflami na innym poziomie niż oglądany.
- Tryb A/B `CONFIG.moinenMaps.spriteMasks = true` (tylko narzędzie dev): łaty bez kafli.
- Ogień: jego shader miesza się z kolorem tła (`fire/shader.mjs mapColor`), nie kafla — na kaflu ton ognia z tła [W, nie oglądane].

## Decyzje tymczasowe (agent, do potwierdzenia)

1. **Granica „nad głową” = wysokość kafla > 0** (wysokość warstwy zniszczeń); ta sama co „uniesiony” w paralaksie. Kafel
   z wysokością 0 i trybem przenikania (occlusion) też jest podłogą.
2. **Wszystko, co moduł maluje na ziemi powyżej 247, leży teraz też na kaflach podłogowych:** dzielnice (250), ich światła (251),
   samochody (255), ogień (256), napisy „na ziemi” (259) i aureola żetonu plus-ultra (255,5). Woda (240) i drogi (245) zostają pod kaflem.
3. **Kafle wideo nie są podłogą** (ruchomego obrazu nie da się upiec) — zostają nad szkodą jak dotąd.
4. **Kafle ukryte nie są podłogą** (gracz ich nie widzi; MG widzi je pół-przezroczyste nad szkodą). Odkrycie = nowe pieczenie.
5. **Tint kafla nie wchodzi do pieczenia** (odłamki bez tintu); łaty mapy tint mają.
6. **Zmiana kafla podłogowego piecze całą scenę** (klucz bazy jest wspólny dla wszystkich obszarów), nie tylko obszary pod kaflem.
   Na scenach z kaflami podłogowymi pierwsze wczytanie po aktualizacji też piecze od nowa (do tego czasu stary wygląd z tła).
7. **Łata gumki na kaflu w wysokiej rozdzielczości jest miększa przy dużym zbliżeniu** (statyczny cache: 1 teksel na piksel sceny),
   tak jak dotąd na tle; nie ruszane.
8. Pył gorąca (`shimmer`, paski tła nad spalenizną) pomijany, gdy nachodzi na kafel podłogowy (paski są z samego tła).
