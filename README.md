# Odjazdy Poznań

**Aplikacja:** https://maciekstrzyzewski1-droid.github.io/odjazdy-poznan/ (na telefonie: „Dodaj do ekranu głównego”)

Osobista tablica odjazdów ZTM Poznań. Pokazuje **wszystkie** bezpośrednie tramwaje i autobusy z przystanków
w wybranym promieniu (np. 400 m) do celu (np. „Praca”) – także te, które planery tras pomijają.

- **Sekcje** na stronie głównej, np. „Do pracy”: z mojej lokalizacji albo zapisanego miejsca → do miejsca/przystanku.
  Każda opcja ma linię, przystanek i dojście pieszo, godzinę odjazdu, minuty do odjazdu, „wyjdź za X min”,
  przystanek docelowy, czas jazdy i godzinę dotarcia na miejsce.
- **Najszybciej / wolniej**: oznacza kurs, który najwcześniej dowiezie na miejsce, i przygasza te, przy których
  późniejszy kurs dowiezie szybciej (np. linia jadąca okrężnie). Nic nie jest ukrywane, chyba że to włączysz.
- **Pieszo**: w każdym zapytaniu z celem wiersz „Pieszo” z odległością, czasem dojścia („ok. 20 min”) i godziną
  dotarcia; liczy się do „najszybciej”, ale nie przygasza kursów. Widoczny, gdy pieszo to najwyżej 45 min albo gdy
  pieszo dotrzesz najwcześniej – także wtedy, gdy w okolicy nie ma przystanku albo kursu.
  Wyłączysz go w Ustawieniach („Pokazuj dojście pieszo jako opcję”).
- **W pobliżu**: wszystkie odjazdy z przystanków wokół Ciebie (promień 100–1000 m).
- **Szukaj**: jedno pole na przystanki, pinezki i adresy Poznania (po początkach słów, przystanki także po środku słowa:
  „aponiera” → Rondo Kaponiera; bez polskich znaków też działa). Adres można wpisać z „ul.”, „os.”, „al.” lub „pl.”
  na początku i z „Poznań” na końcu.
  Pamięta to, co wybierasz (często i niedawno na górze); historia zostaje w telefonie, można ją wyczyścić.
  Ulica wybrana bez numeru wpisuje się do pola i czeka na numer. Tablica przystanku ma filtr słupków i „Dokąd?”.
- **Mapa** z kolorowymi pinezkami (8 kolorów): przytrzymaj mapę albo użyj „+”. Stuknięcie pinezki pokazuje wszystkie opcje
  dojazdu od Ciebie (albo z wybranego miejsca lub przystanku). Pinezka to to samo co „Miejsce”; można ją przypiąć na „Trasy”.
  Gdy w promieniu z ustawień nie ma przystanku, mapa i „Dokąd?” szukają dalej (do 600, 800 albo 1000 m) i mówią o tym.
  Lokalizacja na mapie ma osobną zgodę, bo serwer OpenStreetMap widzi wtedy okolicę użytkownika.
- **Przesiadki**: obok połączeń bezpośrednich – opcje z jedną przesiadką (z dojściem do 250 m między słupkami),
  ale tylko gdy wyraźnie wygrywają (bezpośredni kurs wyjeżdżający nie wcześniej i najwyżej 2 min wolniejszy wygrywa).
  Przy opóźnieniu pierwszego kursu aplikacja ostrzega „przesiadka zagrożona”.
- **Na żywo**: opóźnienia z GTFS-RT ZTM (co 20 s), „zbliża się do: …”, numer pojazdu, odległość pojazdu od Twojego
  przystanku z GPS; kurs, który już minął przystanek, znika – chyba że GPS pokazuje, że pojazd wciąż przy nim stoi.
- **Offline**: cały rozkład miasta (~0,2 MB po kompresji) jest zapisywany w telefonie; lista adresów dochodzi przy
  pierwszym wyszukiwaniu i potem też działa bez internetu (dopóki nowa się nie pobierze –
  w starszej wersji). Mapa bez internetu też się otwiera i pokazuje pinezki, ale podkładu może brakować
  (aplikacja nie zapisuje kafelków OpenStreetMap).

## Skąd dane

Otwarte dane ZTM Poznań: rozkład GTFS (`https://www.ztm.poznan.pl/otwarte-dane/gtfsfiles/`) i GTFS-RT
(`https://www.ztm.poznan.pl/otwarte-dane/gtfs-rt/`). ZTM publikuje nowy plik co 2–4 dni, każdy na ok. 2 tygodnie,
a najnowszy często obowiązuje dopiero od jutra – skrypt `scripts/build-data.mjs` dla każdego dnia wybiera
najnowszy plik obejmujący ten dzień i łączy je. Gdy serwer ZTM chwilowo nie odpowiada, każde pobranie jest ponawiane
(po 5, 15, 45 i 120 s); jeśli to nie pomoże, na stronie zostaje poprzednia wersja.

Serwery ZTM nie wysyłają nagłówków CORS, dlatego przeglądarka nie może pobierać danych bezpośrednio:
rozkład jest przetwarzany wcześniej (GitHub Actions), a dane na żywo idą przez mały pośrednik.

Adresy pochodzą z Państwowego Rejestru Granic (PRG, GUGiK; usługa WFS). Pobiera je skrypt `scripts/build-addr.mjs` –
w CI albo na komputerze. Telefon nigdy nie łączy się z PRG: dostaje gotowy plik z tej samej strony co aplikacja,
a wpisywany tekst nigdzie nie wychodzi.

Znane ograniczenia wyszukiwarki:

- tylko adresy w mieście Poznaniu (bez Swarzędza, Lubonia i innych gmin);
- punkty adresowe bez nazwy ulicy w PRG są pomijane (856 z 63 087, stan z 18.12.2026);
- brak nazw sklepów, lokali i obiektów – tylko przystanki, adresy i Twoje pinezki.

## Uruchomienie lokalne

```bash
node scripts/build-data.mjs
```

Adresy (opcjonalnie; zawsze po `build-data.mjs`, który zapisuje `meta.json` od nowa):

```bash
node scripts/build-addr.mjs
```

```bash
node server/dev-server.mjs
```

Otwórz http://localhost:8787. Serwer lokalny ma wbudowany pośrednik danych na żywo (`/api/rt/trip_updates`).
Testy: `node --test "tests/*.test.mjs"`.

## Publikacja na telefon (darmowo)

1. **Repozytorium na GitHubie** (publiczne – GitHub Pages w darmowym planie wymaga publicznego repo;
   w kodzie nie ma żadnych Twoich danych, miejsca i sekcje są tylko w telefonie).
2. **Settings → Pages → Source: GitHub Actions.** Workflow `.github/workflows/deploy.yml` kilka razy dziennie
   pobiera rozkład i adresy, uruchamia testy i publikuje `app/` pod `https://<login>.github.io/<repo>/`.
   Adresy z PRG są pobierane najwyżej raz w tygodniu (między uruchomieniami trzyma je pamięć GitHub Actions).
   Krok z adresami nigdy nie zatrzymuje publikacji rozkładu: przy błędzie idzie ostatnia dobra kopia,
   a gdy jej nie ma – zapas z repozytorium (`scripts/seed/addr.json`, stan z 20.12.2026). Serwer PRG bywa
   niedostępny z GitHub Actions; zapas odświeżysz, kopiując `.cache/addr/addr.json` po `node scripts/build-addr.mjs --max-age-days 0`.
3. **Dane na żywo (opcjonalnie)**: wdroż `worker/` na Cloudflare Workers (darmowy plan wystarczy z ogromnym zapasem):
   `npx wrangler deploy` w katalogu `worker/` (w `wrangler.toml` ustaw `ALLOWED_ORIGINS` na adres strony).
   Worker przekazuje tylko trzy stałe pliki ZTM i trzyma je w pamięci przez 10 s (Cache API nie działa na `*.workers.dev`).
   Adres workera + `/rt/feeds` (opóźnienia i pozycje pojazdów w jednym pliku) wpisz w GitHubie jako zmienną repozytorium `RT_URL`
   (Settings → Secrets and variables → Actions → Variables) albo w aplikacji: Ustawienia → Dane na żywo.
4. Na telefonie otwórz stronę i wybierz „Dodaj do ekranu głównego”.

GitHub wyłącza zaplanowane workflow w publicznym repo po 60 dniach bez aktywności – dlatego job `keepalive`
co najmniej co 45 dni zapisuje datę w `.github/keepalive`. Gdyby mimo to rozkład przestał się odświeżać,
aplikacja pokaże baner „rozkład nieaktualny”; wtedy Actions → Run workflow.

## Jak to liczy

- Dojście: odległość w linii prostej × 1,3 (kręte ulice) ÷ tempo (domyślnie 80 m/min). Oba parametry w Ustawieniach.
- Połączenie bezpośrednie = kurs, który zatrzymuje się na przystanku w promieniu startu (z możliwością wsiadania)
  i później na przystanku w promieniu celu (z możliwością wysiadania). Dla każdego kursu wybierany jest przystanek,
  z którego można wyjść najpóźniej, i przystanek docelowy, z którego najszybciej dojdziesz do celu.
- Czasy GTFS liczone są od „południa minus 12 h” dnia kursowania (zgodnie ze specyfikacją; kursy nocne ≥ 24:00).
- Opóźnienie z GTFS-RT dotyczy przystanku, do którego jedzie pojazd, i jest przenoszone na dalsze przystanki.
  Wartości > 2 h są ignorowane (błędy źródła), przyspieszenie liczone maks. 3 min, na pętli początkowej 0.

## Struktura

| Ścieżka | Co robi |
|---|---|
| `scripts/build-data.mjs` | pobiera GTFS, wybiera pliki na dni, kompresuje do `app/data/` |
| `scripts/build-addr.mjs` | pobiera adresy z PRG (kopia w `.cache/addr`), sprawdza je i dopisuje plik do `app/data/` i `meta.json` |
| `scripts/lib/` | czytanie ZIP, CSV i odpowiedzi PRG, format pliku adresów, ponawianie pobrań |
| `app/engine.js` | silnik: odjazdy, połączenia, czas Europe/Warsaw, dekoder GTFS-RT, szacunek dojścia pieszo |
| `app/util.js` | drobne narzędzia bez DOM: `esc`, formatowanie odległości, rodzaj linii, znaczek linii |
| `app/state.js` | stan użytkownika: domyślne ustawienia i sprawdzanie danych z pamięci lub z pliku ustawień |
| `app/rows.js` | szablony wierszy wyników (odjazd, połączenie, przesiadka, „Pieszo”, rozwinięcie kursu), karta zgody na lokalizację |
| `app/search.js` | historia wyszukiwania i kolejność podpowiedzi (bez DOM) |
| `app/search-ui.js` | pole wyszukiwania: żetony „Ostatnio” i lista podpowiedzi |
| `app/addr.js` | odczyt pliku adresów, wyszukiwanie ulic i numerów, najbliższy adres |
| `app/pins.js` | pinezki: kolory i operacje na miejscach, sekcjach i historii |
| `app/gps.js` | położenie z przeglądarki: odczyt ciągły i jednorazowy |
| `app/map-view.js` | zakładka „Mapa”: pinezki, położenie GPS, okienka z trasami |
| `app/config.js` | adres pośrednika danych na żywo (w CI nadpisywany zmienną `RT_URL`) |
| `app/app.js`, `style.css`, `index.html` | interfejs (PWA, bez frameworków) |
| `app/sw.js` | tryb offline |
| `server/dev-server.mjs` | serwer lokalny + pośrednik GTFS-RT |
| `worker/rt-proxy.js` | pośrednik GTFS-RT na Cloudflare Workers |
| `tests/` | testy jednostkowe i na prawdziwych danych |

Aplikacja nieoficjalna, niezwiązana z ZTM Poznań. W razie wątpliwości obowiązuje rozkład na przystanku.
