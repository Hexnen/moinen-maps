# rust-anything: co to jest i czy ma sens w naszych modułach

Badanie 2026-11-29, tylko do odczytu (strona repo, README, DECISIONS.md, docs/STATUS.md, CHANGELOG.md, skill
`directory/skills/rust-anything/SKILL.md` + `languages/typescript.md`, czytane jako tekst przez `gh api`). Nic nie zostało
sklonowane, zainstalowane ani uruchomione. W naszych modułach tylko czytałem kod.

## TL;DR

**To nie jest efekt graficzny.** „Rust” w nazwie to język programowania Rust, nie rdza ani korozja. rust-anything to
**narzędzie deweloperskie (CLI + MCP + skill dla agentów)** do przepisywania istniejącego kodu (TS/JS, Python, Go, ...) na
Rust kawałek po kawałku. Każdy kawałek sprawdza na nagranych przypadkach, czy zachowuje się tak samo jak oryginał.

**Werdykt: częściowo.** Jako coś, co działa *w* Foundry: **nie**. To nie jest technika renderowania i nie daje nic na
mapie. Jako narzędzie, którym *przepisalibyśmy* gorący kod JS na Rust→WASM: **częściowo, wąsko**. Ma sens tylko dla
czystych obliczeń w workerach (symulacja balansera, ewentualnie bake zniszczeń), nie dla klatki 6.06 ms. Jest
eksperymentalny i wymaga zainstalowania całego toolchainu Rust. Moja rekomendacja: **na razie nie wdrażać**. Jeśli
kiedyś CPU w workerze stanie się realnym wąskim gardłem, najlepszym pierwszym kandydatem jest `invincible-balancer/engine`.

## 1. Co to jest

| | |
|---|---|
| Repo | github.com/erkamyaman/rust-anything (utworzone 2026-11-16, ~11k gwiazdek, bardzo młode, CHANGELOG 130 kB w 2 tygodnie) |
| Licencja | MIT OR Apache-2.0 (do wyboru). Wygenerowane porty należą do nas |
| Język narzędzia | Rust. Dystrybucja przez `cargo install` lub `npm i -g rust-anything` |
| Wejście | Repozytorium z kodem źródłowym + „workload”, czyli komenda uruchamiająca wolną część aplikacji (np. `node bench.mjs`) |
| Wyjście | Katalog `<repo>/rust/` z crate'ami Rust (`src/port.rs` = port, `src/js.rs` = generowany klej), nagrane przypadki `cases.jsonl`, raport `REPORT.md`. Dla JS: moduł napi-rs (natywny dodatek Node) albo pakiet wasm-bindgen |
| Kto pisze Rust | **Agent AI (Claude Code / Codex / ...), nie narzędzie.** Narzędzie daje „ground truth” i bramkę jakości |

### Technika (pipeline)

1. `profile`: uruchamia workload pod profilerem języka (`node --cpu-prof`) i szereguje funkcje po czasie inkluzywnym.
2. `bridge`: tworzy crate Rust z bindingami dla jednej jednostki (funkcji/modułu). Dla TS/JS:
   **napi-rs**, gdy kod potrzebuje Node; **wasm-bindgen**, gdy jest przenośny ("Portable code must keep running in browsers",
   DECISIONS A4).
3. `record`: **uruchamia oryginał** (w Node) na generowanych wejściach, wejściach podanych ręcznie albo wywołaniach
   z istniejących testów (`--from-tests`) i zapisuje, co zwraca, rzuca i drukuje. `--pin-clock` ustala zegar i `Math.random`.
4. Agent pisze `port.rs`.
5. `diff` / `fuzz` / `bench` / `gate`: odtwarza wszystkie przypadki przez ten sam wrapper, którego użyją wywołujący.
   Gate to: wszystkie przypadki zgodne + fmt + clippy + `cargo test` + kontrola `unsafe`, stubów i wklejonych odpowiedzi.
6. `enable` / `disable`: podmienia wywołujących na wersję Rust (z wyłącznikiem awaryjnym).

Do tego jest tryb „whole app” (CLI/serwery HTTP z front-door w Rust) i tryb `go` (cała pętla na najgorętszej funkcji).

### Wymagania runtime / toolchain

- Rust (`cargo`, `rustfmt`, `clippy`), dla WASM także `wasm-bindgen-cli` w sprawdzanej wersji (DECISIONS L8: nie wasm-pack).
- **Node 22.6+** do nagrywania i profilowania JS.
- Agent AI do pisania portów (tokeny).
- Ostrzeżenie z README: nagrywanie uruchamia prawdziwy kod oryginału. Sandbox (`--sandbox`) jest tylko na Linux (bubblewrap)
  i macOS. **Na Windows sandboxa brak.**

### Co sami autorzy mówią o wydajności (ważne dla nas)

- „every x18n core port was correct and slower” (DECISIONS X5). **Pojedyncze małe funkcje w Rust/WASM są wolniejsze niż
  JIT V8**, bo przekraczanie granicy JS↔WASM kosztuje. Przykład z CHANGELOG: port WASM wołany raz na element z pętli JS był
  **7.6x wolniejszy**.
- Zysk pojawia się tylko przy **batchowaniu**: dane przekraczają granicę raz, a pętla działa po stronie Rust (S9, S10). Np.
  wyszukiwanie x18n: 11.5x szybciej w WASM, ale z indeksem przygotowanym raz.
- W WASM rayon działa **na jednym wątku** (S10). Wielordzeniowość jest tylko dla napi (Node), a nie w przeglądarce.

### Stan dojrzałości (docs/STATUS.md, 2026-11-28)

- Most WASM: „Verified” tylko na jednym projekcie (x18n search).
- `enable`/`disable`: „wasm units untested”.
- Build WASM pisze `pkg/package.json` z `"type": "commonjs"` (CHANGELOG), czyli wyjście jest pod **Node**, nie pod przeglądarkę.
  Do Foundry trzeba by samodzielnie przebudować `port.rs` przez `wasm-bindgen --target web` (nie weryfikowałem, czy narzędzie
  ma na to opcję: w przejrzanych dokumentach nie znalazłem `--target web`).

## 2. Czy to możliwe w naszych modułach

### Czego NIE da

- **Nie jest efektem wizualnym.** Do warstwy zniszczeń, pogody, ognia, paralaksy ani pixel-vfx nie wnosi żadnej nowej
  techniki obrazu.
- **Nie pomaga klatce 6.06 ms.** Nasza klatka jest głównie po stronie GPU (shadery PIXI/WebGL: lens deszczu ~0.3–0.5 ms,
  pomiary w `weather-research.md`). Kod na wątku głównym, który co klatkę dotyka obiektów PIXI, musi zostać w JS. Przy
  wywołaniach co klatkę koszt granicy JS↔WASM i wynik „leaf functions stay slower than V8's JIT” działają przeciwko nam.
- **Nie działa w Foundry jako narzędzie.** Moduł to kod tylko przeglądarkowy (skill foundry-vtt-module: brak wejścia
  serwerowego). rust-anything to CLI na maszynie dewelopera, a do Foundry trafiłby wyłącznie gotowy plik `.wasm` + klej JS.
- **Nie obsługuje Lua.** Silnik wody `moinen-maps/lib/wowe` to Lua w wasmoon, więc rust-anything go nie przeniesie
  (ręczny port to osobny temat).

### Co technicznie DA SIĘ zrobić

WASM w modułach jest już u nas sprawdzony: `moinen-maps/lib/wasmoon/glue.wasm` (Lua, ładowany w `lib/water-worker.js`) i
`moinens-ai-gen/vendor/transformers/ort-wasm-*.wasm`. Mamy też gotową architekturę workerów: `destruction/bake.mjs` →
`worker.mjs`, `fire/fire.mjs` (field worker), `water/engine.mjs`, `net/chunk-worker.mjs`, `map-parallax/depth-worker.mjs`,
`invincible-balancer` (sim w Web Workerze). Port Rust→WASM wpiąłby się **wewnątrz istniejącego workera**, bez zmian w
renderowaniu.

Warunek rust-anything: jednostka musi dać się **uruchomić i nagrać w Node** (czysta funkcja, bez `canvas`, `PIXI`, `game`,
`OffscreenCanvas`) i mieć dużą pętlę do zbatchowania.

| Kandydat | Plik(i) | Czy pasuje | Uwagi |
|---|---|---|---|
| **Symulacja Monte Carlo balansera** | `invincible-balancer/engine/sim.mjs` + `combat.mjs` (2008 linii), `tactics.mjs`, `zones.mjs`... | **Najlepszy** | Czyste `.mjs`, działa w Node (są `test-*.mjs`), więc `record --from-tests` jest możliwy. Tysiące walk = naturalny batch. Wynik: więcej symulacji w tym samym `budgetMs`. Ryzyko: duża, gałęziasta logika reguł z obiektami, czyli dużo serde/JSON przez granicę, a to przypadek, w którym autorzy notowali spowolnienia |
| Bake zniszczeń | `moinen-maps/scripts/destruction/core.mjs` (2125 linii) w `worker.mjs` | Częściowo | Pętle po pikselach = dobry profil dla WASM. Testy `dev/*.test.mjs` w Node istnieją. Ale `source.mjs` używa `OffscreenCanvas` 2D (nie w Node), a ostatnie optymalizacje JS już dały duże zyski (redo 450→65 ms, `TODO-ogien-pogoda.md`). Wymóg „0 px różnicy” jest twardy, a JS `Math.round` i zaokrąglenia ≠ Rust (pułapki w `typescript.md`) |
| Pola ognia / pyłu | `fire/model.mjs`, `dust-model.mjs`, `burst-model.mjs` | Może | Trzeba najpierw zmierzyć, czy to w ogóle gorące. Część już siedzi w workerze |
| Przygotowanie głębi paralaksy | `moinens-map-parallax/scripts/depth-prep.mjs`, `align.mjs` | Może | Jednorazowe na mapę, w workerze. Zysk odczuwalny tylko przy dużych mapach. Najpierw zmierzyć |
| PNG / chunki | `destruction/png.mjs` | Nie | Już używa natywnego `CompressionStream` (deflate w przeglądarce). WASM nic tu nie da |
| Cokolwiek co klatkę (PIXI, filtry, tickery) | `fire/display.mjs`, `weather/*`, pixel-vfx `core.mjs` | **Nie** | GPU + obiekty PIXI. Granica JS↔WASM zje zysk |

**Pasujący moduł:** w pierwszej kolejności `invincible-balancer`, w drugiej warstwa zniszczeń `moinen-maps`
(bake w workerze). `moinens-map-parallax`, `moinen-pixel-vfx` i `moinens-ai-gen` raczej nie (GPU / już WASM od onnxruntime).

## 3. Przybliżone podejście (gdyby właściciel kiedyś chciał)

1. **Najpierw pomiar bez narzędzia.** Zmierzyć istniejącymi narzędziami (`moinen-maps/dev/*bench*`, czas sim w balanserze), czy
   CPU w workerze jest realnym problemem użytkownika. Jeśli nie, koniec tematu.
2. Za zgodą właściciela zainstalować: Rust + clippy + rustfmt, `wasm-bindgen-cli`, `rust-anything` (cargo albo npm).
   **To jest pobieranie i uruchamianie cudzego kodu, więc wymaga wyraźnej zgody.**
3. Pracować na **kopii** modułu (README: nagrywanie wykonuje prawdziwy kod, a na Windows nie ma sandboxa).
4. `rust-anything profile <kopia> -- node engine/demo-combat.mjs` → wybrać jednostkę z pętlą. Potem
   `bridge --kind wasm --batch <fn>:<param>` → `record --from-tests -- node engine/test-sim.mjs` → port przez agenta →
   `diff`/`fuzz`/`gate`/`bench`.
5. Przebudować `port.rs` pod przeglądarkę: `cargo build --target wasm32-unknown-unknown` + `wasm-bindgen --target web`.
   Plik `.wasm` + klej ESM wrzucić do `vendor/` modułu i ładować w **istniejącym** workerze (wzór: wasmoon). Fallback na JS,
   gdy WASM się nie załaduje (tak jak `fire.mjs` robi fallback na wątek główny).
6. Weryfikacja na żywo (lane server, gracz ≠ GM), porównanie wyników z JS (seed), dopiero potem przełącznik.

## 4. Koszt

| Pozycja | Szacunek |
|---|---|
| Wydajność klatki (6.06 ms) | **0 ms zysku.** Port dotyczy tylko workerów, więc wątek główny i GPU bez zmian. Wymiana danych worker↔WASM to kopie buforów, poza klatką |
| Wydajność workera | Nieznana bez pomiaru. Według autorów: pojedyncze funkcje wolniejsze niż JIT, batch 3–11x szybszy, w przeglądarce **jeden wątek**. Realistycznie 1.5–4x dla pętli pikselowych/symulacji, ale może wyjść <1x (ich własne dane) |
| Rozmiar | +50–500 kB `.wasm` na jednostkę (orientacyjnie, niezmierzone) |
| Przygotowanie assetów | Brak grafik. Za to build-step Rust w repo modułu (dziś moduły są czystym JS bez kompilacji, poza wasmoon/onnx jako gotowe binarki) |
| Zależności | Rust toolchain, wasm-bindgen-cli, Node 22.6+, rust-anything, agent AI (tokeny: kilka tur na jednostkę, `--rounds 3` domyślnie) |
| Utrzymanie | Każda zmiana reguł w JS = ponowne nagranie + port Rust. `app drift`/`gate` to wychwyci, ale **dwie implementacje do pilnowania**. Balanser i bake zmieniają się często, więc to duży koszt stały |
| Pieniądze | Narzędzie darmowe. Koszt = tokeny agenta (nie płatne API obrazów) |

## 5. Ryzyka

1. **Młodość narzędzia.** 2 tygodnie od utworzenia, most WASM zweryfikowany na jednym projekcie, `enable` dla WASM
   nietestowane, wyjście WASM pod Node (CommonJS), a nie pod przeglądarkę.
2. **Zgodność bajt w bajt.** Nasze bramki wymagają „0 px różnicy” i „GM = gracz”. Różnice JS↔Rust w zaokrąglaniu
   (`Math.round(-2.5)`), `toFixed`, sortowaniu i liczbach f64 → i32 to typowe pułapki (`languages/typescript.md`). Nagrane
   przypadki pokrywają tylko to, co nagrano.
3. **Fałszywy zysk.** Port, który przechodzi `gate`, może być wolniejszy (autorzy: wszystkie porty x18n core były poprawne
   i wolniejsze). Zawsze trzeba `bench` w przeglądarce, nie tylko w Node.
4. **Brak wątków w WASM w przeglądarce.** Wielowątkowy WASM wymaga SharedArrayBuffer i nagłówków COOP/COEP. Nie
   sprawdzałem, czy Foundry v14 je wysyła (niezweryfikowane). Domyślnie zakładać jeden wątek.
5. **Bezpieczeństwo przy nagrywaniu.** Wykonuje kod oryginału, a na Windows sandboxa brak. Pracować na kopii.
6. **Koszt utrzymania dwóch implementacji** przy szybko zmieniających się regułach (balanser, zniszczenia).
7. **Instalacja cudzego oprogramowania** (cargo/npm) wymaga zgody właściciela. W tym badaniu nic nie było instalowane.

## Co zweryfikowane, a co nie

- Zweryfikowane (z dokumentów repo czytanych jako tekst): opis, licencja, pipeline, mosty napi/wasm, ostrzeżenia o
  wydajności, stan w STATUS.md, wyjście WASM jako CommonJS.
- Zweryfikowane (w naszym kodzie): WASM już działa w modułach (wasmoon, onnxruntime), istnieją workery dla bake/fire/water/
  chunków/głębi/sim, `png.mjs` używa `CompressionStream`, balanser ma testy w Node.
- **Niezweryfikowane:** jakikolwiek realny zysk na naszym kodzie (nic nie mierzyłem), rozmiar `.wasm`, czy rust-anything
  umie zbudować `--target web`, nagłówki COOP/COEP w Foundry v14.
