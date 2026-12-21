# PageVM Lab

Prywatne repozytorium aplikacji dla lab.pagevm.com. Laboratorium służy do obserwacji wag i wykonywania lokalnych prób generacji z pliku GGUF. Użytkownik kontroluje wybór modelu, parametry i zakończenie sesji.

## Granice publikacji

- W przeglądarce działają kod interfejsu, obliczenia oraz silnik WebAssembly.
- Serwer dostarcza statyczną aplikację. Pliki wag, pytania i odpowiedzi pozostają na urządzeniu.
- Publiczne wydanie zawiera wyłącznie jawnie wybrane pliki przeglądarkowe oraz informacje licencyjne zależności. Repozytorium, dane testowe i kopie sesji pozostają prywatne.
- Osobny serwis [OQLLM Lab](https://lab.oqllm.com/) dokumentuje wcześniejsze eksperymenty. Korzystanie z bramki OQLLM i udostępnianie modelu wymagają odrębnej decyzji właściciela.

## Rozwój

Zasady współpracy opisuje [AGENTS.md](AGENTS.md). Nowe zadania przydziela projektowy skrypt [new-ticket.sh](project/new-ticket.sh). Sprawdź zgodność przez projektowy [governance-check.sh](project/governance-check.sh).
