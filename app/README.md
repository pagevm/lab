# Onitok Lab

Interfejs działa lokalnie w karcie. Do demonstracji wystarczy przeglądarka. Wybierz niewielki zaufany GGUF v3 z dysku albo przeciągnij go do okna. Dla modelu bazowego wpisz początek zdania i wybierz **Generuj**. Po załadowaniu strony można odłączyć sieć i zmienić model bez przeładowywania karty.

## Odtwarzanie wydania

Z katalogu głównego repozytorium wykonaj w Pythonie 3.10 lub nowszym

```sh
python3 app/build.py .subactor/recovery/onitok-release-001
python3 -m http.server 8200 --bind 127.0.0.1 --directory .subactor/recovery/onitok-release-001
```

Otwórz http://127.0.0.1:8200/. Każde wydanie wymaga nowej ścieżki. Generator pobiera paczkę wllama 2.4.0 i sprawdza SHA-512 przed rozpakowaniem dwóch wskazanych plików. Do budowania bez sieci przekaż plik tgz przez `--archive`. Przeglądarka pobiera silnik i WebAssembly z tej samej domeny. Publikuj tylko osiem plików z katalogu wydania, po porównaniu ich skrótów. Serwer musi obsłużyć moduły JavaScript.

## Kontrola

```sh
python3 -m pip install -r tests/requirements.txt
node --test tests/gguf.test.mjs
python3 tests/browser.py .subactor/recovery/onitok-release-001 /ścieżka/do/modelu.gguf
```

Testy wymagają Node 20 lub nowszego, Playwright dla Pythona i Chrome. Drugi test odłącza sieć przed wyborem danych, sprawdza historię, zatrzymanie i eksport JSON. Można podać kolejne ścieżki, aby sprawdzić przełączanie modeli. Bez plików test obejmuje tylko demo i odrzucanie niepoprawnego wejścia.

## Ograniczenia

WASM pracuje na jednym wątku CPU. Przyjęty limit 768 MiB na plik i 16 MiB na nagłówek nie gwarantuje wolnej pamięci. Silnik otrzymuje lokalny plik po kontroli układu jego tensorów. Otwieraj wyłącznie modele z zaufanych źródeł. Testy obejmują rodzinę SmolLM2 135M. Kontekst ma 512 tokenów. Ustawienie temperatury wpływa na generowanie. Zmiana precyzji na mapie symuluje zaokrąglenie wyłącznie widocznej próbki. Wykres przedstawia odstępy czasu obserwowane w przeglądarce, w tym koszt przygotowania pierwszego tokenu.

Historia istnieje w pamięci karty. JSON zawiera tekst użytkownika oraz odpowiedź. Przed przekazaniem pliku usuń dane prywatne. Aplikacja nie wymaga konta OQLLM ani dostępu do sieci TellMesh.
