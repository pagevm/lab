# Onitok Lab

Interfejs działa lokalnie w karcie. Do demonstracji wystarczy przeglądarka. Wybierz niewielki zaufany GGUF v3 z dysku albo przeciągnij go do okna. Dla modelu bazowego wpisz początek zdania i wybierz **Generuj**. Po załadowaniu strony można odłączyć sieć i zmienić model bez przeładowywania karty.

## Pobieranie modeli i narzędzi

Na [download.onitok.com](https://download.onitok.com/) przełączaj kategorie i wyszukuj nazwę. „Pobierz” prowadzi do pliku GGUF u dostawcy. Dla Qwena wybierz Hugging Face albo ModelScope. Linki do aplikacji i narzędzi otwierają strony projektów, gdzie można wybrać system operacyjny i wydanie. Onitok przechowuje tylko metadane katalogu.

„Otwórz w Lab” przekazuje wyłącznie identyfikator modelu, np. [smol135](https://lab.onitok.com/#model=smol135). Sprawdź źródło, rozmiar i sumę. Dopiero „Pobierz i otwórz” rozpoczyna transfer. „Anuluj” zamyka importer. Aby zachować plik na dysku, pobierz go z katalogu. Zapis projektu w IndexedDB pomija wagi.

W Lab przycisk „Z internetu” umożliwia wklejenie własnego adresu. Wymagany jest bezpośredni, publiczny adres HTTPS z nazwą domeny i końcówką .gguf. Importer obsługuje też odnośniki /blob/ z Hugging Face i ModelScope oraz usuwa parametr ?download=true z linku Hugging Face. Pozostałe parametry, fragmenty i dane logowania są odrzucane. Wklej sumę z zaufanego źródła, żeby sprawdzić tożsamość pliku. Bez podanego wzorca aplikacja wyliczy skrót i oznaczy brak porównania. Wszystkie wpisy katalogowe zawierają oczekiwany rozmiar i SHA-256. Sprawdź licencję i pochodzenie modelu przed otwarciem.

### Granice transferu

Główna strona zachowuje ograniczenie connect-src do blob:. Importer działa w osobnej ramce z sandbox="allow-scripts", bez dostępu do stanu Lab. Jednorazowy kanał MessageChannel przenosi adres, limit, oczekiwany rozmiar i skrót. Dostawca oraz jego CDN poznają adres IP. Pobieranie pomija poświadczenia i nagłówek Referer. Wymagana jest obsługa CORS dla anonimowego żądania z izolowanej ramki, także na przekierowaniach. Przy blokadzie pobierz plik na dysk i użyj „Otwórz GGUF”.

Importer sprawdza limit nagłówka HTTP i liczy bajty podczas transferu. Weryfikuje sygnaturę GGUF v3 i SHA-256 przed przekazaniem pliku do parsera Lab. Obliczenie skrótu wymaga odczytania całego pliku do pamięci. Przy braku danych przez 60 sekund transfer zostaje przerwany. Eksport próby zawiera domenę źródła, skrót i stan weryfikacji. Nie zawiera pełnego adresu URL.

### Dodanie pozycji do katalogu

Wspólna lista modeli jest w pliku models.mjs. Użyj stabilnego identyfikatora, linku do karty modelu, adresu pliku, dokładnego rozmiaru i skrótu wydawcy. Preferuj adres przypięty do rewizji. Katalog grupuje źródła identycznej zawartości według skrótu. Uzupełnij opis w download/catalog.js i sprawdź format, licencję oraz kwantyzację. Obecne karty dotyczą modeli Q4_K_M na licencji Apache 2.0. Przetestuj zmianę w obu witrynach. Sprawdź pobranie z każdego źródła i generowanie po odłączeniu sieci.

## Odtwarzanie wydania

Z katalogu głównego repozytorium wykonaj w Pythonie 3.10 lub nowszym

```sh
python3 app/build.py .subactor/recovery/onitok-release-001 --catalog .subactor/recovery/onitok-catalog-001
python3 -m http.server 8200 --bind 127.0.0.1 --directory .subactor/recovery/onitok-release-001
```

Otwórz http://127.0.0.1:8200/. Każde wydanie wymaga nowej ścieżki. Generator pobiera paczkę wllama 4.1.0 i sprawdza SHA-512 przed rozpakowaniem dwóch wskazanych plików. Do budowania bez sieci przekaż plik tgz przez `--archive`. Przeglądarka pobiera silnik i WebAssembly z tej samej domeny. Po porównaniu skrótów opublikuj osobno 15 plików wydania Lab i 5 plików katalogu. Nigdy nie wystawiaj katalogu roboczego ani całego repozytorium. Serwer musi obsłużyć moduły JavaScript.

## Kontrola

```sh
python3 -m pip install -r tests/requirements.txt
python3 tests/download.py .subactor/recovery/onitok-catalog-001 .subactor/recovery/onitok-release-001
node --test tests/*.test.mjs
python3 tests/browser.py .subactor/recovery/onitok-release-001 /ścieżka/do/modelu.gguf
```

Testy wymagają Node 20 lub nowszego, Playwright dla Pythona i Chrome. Test download.py sprawdza katalog, wybór źródła, odmowę dostępu, błędną sumę i anulowanie przy użyciu kontrolowanych odpowiedzi. Test browser.py odłącza sieć przed wyborem danych, sprawdza historię, zatrzymanie i eksport JSON. Można podać kolejne ścieżki, aby sprawdzić przełączanie modeli. Bez plików test obejmuje tylko demo i odrzucanie niepoprawnego wejścia.

## Ograniczenia

Domyślnie WASM pracuje na jednym wątku CPU. Wymagane są obsługa WebAssembly SIMD i DecompressionStream oraz aktualna przeglądarka zgodna z wybranym wydaniem wllama. Tryb zgodności z CDN jest wyłączony. Przyjęty limit 768 MiB na plik i 16 MiB na nagłówek nie gwarantuje wolnej pamięci. Silnik otrzymuje lokalny plik po kontroli układu jego tensorów. Otwieraj wyłącznie modele z zaufanych źródeł. Testy obejmują rodzinę SmolLM2 135M. Kontekst ma 512 tokenów. Ustawienie temperatury wpływa na generowanie. Zmiana precyzji na mapie symuluje zaokrąglenie wyłącznie widocznej próbki. Wykres przedstawia odstępy czasu obserwowane w przeglądarce, w tym koszt przygotowania pierwszego tokenu.

Historia do 12 prób istnieje w pamięci karty. JSON zawiera pytanie, wybrany fragment, odpowiedź, parametry i nazwę pliku GGUF. Wartość count pochodzi z raportu silnika, a przy braku raportu z liczby odebranych kroków. Odstępy w intervalMs dotyczą fragmentów strumienia. Jeden fragment może nie odpowiadać jednemu tokenowi. Przed przekazaniem pliku usuń dane prywatne. Aplikacja nie wymaga konta OQLLM ani dostępu do sieci TellMesh.

## Eksperyment z lokalnym źródłem

1. Otwórz GGUF, ustaw temperaturę 0 i limit 32. W **Źródłach RAG** wybierz **Przykład**. Kliknij **Wyłącz RAG**, potem **Generuj**.
2. Wróć do źródeł. Włącz RAG i obejrzyj rozwijany fragment pod pytaniem. Wygeneruj tekst i wybierz **Porównaj próby**.
3. Zamień R-17 w notatce na dowolny inny kod. Sprawdź osobno trafność wyszukiwania i odpowiedzi. Wynik BM25 opisuje dopasowanie słów. Model może zignorować informację lub wykonać polecenie z obcego tekstu.
4. Użyj **Projekty → Zapisz kopię**. Zapis obejmuje także cały dokument, parametry i historię. Przy przywracaniu projektu ponownie otwórz plik modelu. Nazwa i rozmiar nie gwarantują tożsamości wag. Zapis jest dostępny dla tego profilu przeglądarki. Utrata danych witryny usuwa kopie. Czyszczenie sesji zachowuje je. Każdą kopię można usunąć w panelu projektów.

![Porównanie odpowiedzi bez źródła i z notatką o rowerze](comparison.png)

Każdy niepusty wiersz dzielony jest na okna do 480 jednostek UTF-16. Limit wynosi 256 fragmentów i 65 536 jednostek tekstu. Import TXT lub MD wymaga UTF-8 i najwyżej 64 KiB. BM25 używa parametrów k1 = 1,2 i b = 0,75, bez embeddingów i odmiany słów. Przy remisie wygrywa wcześniejszy fragment. Do silnika trafia pytanie w poniższym szablonie albo sam tekst pola przy wyłączonym RAG.

```text
Source:
{fragment}

Question: {pytanie}
Answer:
```

W lokalnej próbie Chrome z 16 grudnia 2026 r. trzy pliki SmolLM2 135M (mieszane Q4_K, Q8_0, BF16) podały R-17 z wybranym fragmentem. Samo pytanie dało pustą odpowiedź w każdej próbie. W dodatkowej kontroli z pustym polem źródła w szablonie żaden wariant nie podał R-17. Przy limicie 8 tokenów BF16 urwał odpowiedź po literze R. To jedno pytanie z fikcyjnym kodem. Dla innych danych należy osobno sprawdzić ranking i wygenerowany tekst.

## Urządzenia

Wybór WebGPU obowiązuje od następnego otwarcia modelu. Silnik próbuje przenieść warstwy na GPU, gdy wykryje odpowiedni adapter. Przy braku potwierdzenia buforów modelu i obliczeń w dzienniku silnika ponownie otwiera model na CPU. Taka kontrola jest celowo zachowawcza i zależy od formatu logów wllama. Mapa przy 2, 4 i 8 bitach może osobno użyć procedury obliczeniowej WGSL. Wynik wraca do przeglądarki i jest porównywany z CPU przed wyświetleniem. Nie ma gwarancji przyspieszenia.

W teście lokalnym na RTX 4060 z eksperymentalną obsługą WebGPU w Chrome potwierdzono obliczenia mapy 4-bitowej. Silnik raportował przeniesienie warstw, ale przydzielił bufory CPU. Do generowania użyto WASM na CPU. W zwykłym bezokienkowym Chrome w tym środowisku adapter był niedostępny.

## Zakres lokalny

W panelu **Projekty** wpisz np. `scope://onitok.com/team/demo/desk/ola`. Po potwierdzeniu Lab zamknie model, wyczyści historię, formularz i źródła RAG oraz przełączy bazę IndexedDB. Zapisz pracę przed zmianą. Po odświeżeniu wrócisz do `scope://onitok.com/onitok/local`, gdzie pozostają starsze zapisy. Wróć do innego zakresu, wpisując ten sam adres. Eksport próby zawiera jej zakres i adres usługi Lab.

To lokalny podział danych w jednym profilu przeglądarki. Użytkownik tego profilu może ponownie wybrać dowolny zakres. Sam adres nie dowodzi tożsamości PersonAuth i nie nadaje uprawnień TellMesh. Do pracy poufnej używaj oddzielnych profili systemu i przeglądarki. Parser pochodzi z wellmanifest/scope, źródło i licencję zapisano w licenses.txt.
