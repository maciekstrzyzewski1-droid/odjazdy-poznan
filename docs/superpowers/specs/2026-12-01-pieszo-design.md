# Pieszo jako opcja – projekt (mała zmiana)

## Po co
Cel aplikacji: łatwe poruszanie się po Poznaniu ze **wszystkimi** opcjami. Dziś sekcja „skąd → dokąd”
pokazuje tylko tramwaje i autobusy. Gdy cel jest blisko, najszybszą opcją bywa dojście pieszo,
a aplikacja tego nie mówi.

## Cele
- W każdym zapytaniu z celem (sekcje na stronie głównej, widok sekcji, tablica przystanku z „Dokąd?”)
  pojawia się wiersz **„Pieszo”** z czasem dojścia i godziną dotarcia na miejsce.
- Jeśli pieszo dotrzesz najwcześniej, wiersz dostaje znacznik **„najszybciej”** (zamiast kursu).

## Nie-cele
- Prawdziwa trasa piesza po ulicach, poprawka dla mostów i torów.
- Rower, hulajnogi, pociągi (pociągi uznane za nieistotne).
- Pamięć tras na mapie (pomysł odłożony).
- Podział `app.js` na mniejsze pliki (osobne zadanie).

## Anty-cele
- Lokalizacja nie może opuścić telefonu (obietnica z polityki prywatności).
- Wiersz „Pieszo” nie może zasłaniać kursów: przy dalekim celu ma się nie pojawiać.

## Podejścia
| | Na czym polega | Za | Przeciw |
|---|---|---|---|
| **A (wybrane)** | odległość w linii prostej × współczynnik krętości (Ustawienia, dziś 1,3) ÷ tempo marszu | offline, natychmiast, prywatne | przy rzece/torach wynik za krótki → opis „ok.” |
| B | trasa z zewnętrznej usługi (np. OpenRouteService) | dokładne | wysyła lokalizację na zewnątrz, wymaga sieci, limity |
| C | własna sieć chodników Poznania w aplikacji | dokładne i prywatne | kilka MB danych, osobny projekt |

Maciek wybrał A.

## Jak działa (A)
- **Punkty:** start = pozycja GPS / zapisane miejsce / środek zespołu przystanków; cel = miejsce / środek zespołu.
- **Czas:** `minuty = odległość × krętość ÷ tempo` (te same ustawienia co dojście do przystanków).
- **Kiedy widoczny:** gdy czas pieszo ≤ 45 min **albo** pieszo jest najszybszą opcją. Nie pokazujemy, gdy start i cel są < 50 m od siebie.
- **Wiersz:** zamiast numeru linii ikona pieszego; „Pieszo · ok. 1,2 km”; po prawej „ok. 20 min”
  i „na miejscu 17:45”; wyjście „teraz”. Po stuknięciu krótka informacja, jak to liczymy i że przy rzece/torach może wyjść dłużej.
- **Kolejność:** sortowanie „Odjazd” → wiersz na górze (wychodzisz teraz); „Na miejscu” → według godziny dotarcia.
- **„Najszybciej”:** liczone ze wszystkich opcji razem z pieszo. Pieszo nie przygasza kursów („wolniej” zostaje tylko między kursami).
- **Ustawienia:** przełącznik „Pokazuj dojście pieszo jako opcję” (domyślnie włączony).

## Decyzje wykonawcy (moje)
- Próg 45 min i 50 m – stałe w kodzie (nazwane), bez ustawienia.
- Obliczenie jako czysta funkcja w `engine.js` (testowalna), wyświetlanie w `app.js`.
