# Pomysły po rozmowie z 7.12.2026 (jeszcze nie projekt)

Stan: **nic z tego nie jest budowane**. Kolejność ustalona z Maćkiem:
1. **Pieszo jako opcja** – projekt zatwierdzony (`2026-12-01-pieszo-design.md`), następny krok: plan wdrożenia.
2. **Mapa dojazdu** – do zaprojektowania po „Pieszo”.
3. **Pamięć tras w innych miastach** – odłożona.

**Aktualizacja 19.12.2026:** po „Pieszo” wchodzą najpierw wyszukiwarka z pamięcią, adresy Poznania i mapa z kolorowymi
pinezkami – projekt zatwierdzony: `2026-12-19-pinezki-wyszukiwarka-design.md`. Ta mapa jest pierwszym krokiem
„Mapy dojazdu”; reszta (kropki przystanków z liniami, rozpisane przesiadki) – kolejny etap.

## Cel nadrzędny (słowami Maćka)
Łatwe, samodzielne poruszanie się po Poznaniu ze wszystkimi opcjami: zawsze wiedzieć, czym dojadę
do domu, pracy czy do dziewczyny, z każdego miejsca – bez pamiętania numerów. Pociągi nieistotne.

## 2. Mapa dojazdu (najmocniejszy pomysł)
- Osobny widok mapy dla każdego zapisanego miejsca (Dom, Praca, Dziewczyna… – nazwy własne).
  Wybór miejsca zmienia na mapie numery linii, które tam dowożą.
- Kropki przystanków (nie granice dzielnic – w jednej dzielnicy bywa i bezpośrednio, i nic):
  zielone = stąd bez przesiadki, z numerami linii i czasem jazdy.
- **Decyzja Maćka:** gdzie nie ma nic bezpośrednio, trzeba *dowieźć człowieka do celu*: rozpisać
  przesiadkę – **gdzie i o której** (np. „3 do Ronda Kaponiera, tam 16 o 17:42”).
- Technicznie: aplikacja zna wzorce tras, więc „z których przystanków jedzie coś prosto do celu” liczy się
  w ułamku sekundy, offline, bez nowych danych; przesiadki – na bazie istniejącego `transferConnections`.

## Pomysł dodatkowy: nawigacja do przystanku i dostęp
- Maćkowi podoba się w jakdojade precyzyjne prowadzenie pieszo do przystanku.
- Pogłębienie: informacja o **dojściu do słupka** – schody, zejście pod most/wiadukt, szczególne miejsca.
- Przykład z życia: **Słowiańska i cała trasa na Os. Sobieskiego (PST, „Pestka”)** – przystanki są poniżej
  poziomu ulicy, trzeba zejść pod most; przy pierwszym szukaniu Maciek błądził ok. 15 minut.
- Do sprawdzenia przy projektowaniu: GTFS ZTM nie ma `pathways.txt`; możliwe źródła to dane OSM
  (schody `highway=steps`, wejścia) albo własne notatki przy słupkach w aplikacji (np. „zejdź schodami pod wiaduktem”).

## 3. Pamięć tras w innych miastach (odłożone)
- Idea: trasy powtarzane w innym mieście (np. Wrocław, „z dworca do babci”) zapisują się w historii;
  „ta trasa powtórzyła się 3 razy” → nadaj nazwę → jednym stuknięciem najszybsze połączenie;
  mapa „odkrytych” obszarów jak w grze.
- Koszt: dane każdego miasta osobno; aplikacja w przeglądarce nie nagra przejazdów w tle (tylko aplikacja ze sklepu).
- Tańszy krok na później (Poznań): „sprawdzałeś tę trasę 3 razy – zapisać jako sekcję?”.
- Prywatność: historia miejsc tylko w telefonie.

## Inne ustalenia z 1–7.12
- Linia 169 z Zamku 1.12 ok. 17:30 (kurs 17:37 → Łużycka, słupek ZAME01) **jest** w Odjazdach i w danych ZTM;
  pominęło go jakdojade.
- Na razie bez Google Play i bez e-maila w polityce prywatności; aplikacja dla Maćka i znajomych z UEP.
