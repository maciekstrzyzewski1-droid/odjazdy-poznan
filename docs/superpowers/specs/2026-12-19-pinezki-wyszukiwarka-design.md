# Pinezki, wyszukiwarka z pamięcią i adresy Poznania – projekt

Stan: **zaimplementowane na gałęzi feat/pinezki, czeka na publikację** (projekt zatwierdzony przez Maćka 19.12.2026:
„Pasuje, ruszaj”). Zmiana względem projektu: ulica wybrana bez numeru wpisuje nazwę ulicy do pola i czeka na numer.
Kontynuacja `2026-12-01-pieszo-design.md`
(wiersz „Pieszo”) i pierwszy krok pomysłu „Mapa dojazdu” z `2026-12-07-pomysly-mapa-dojazdu.md`.

## Po co
Słowami Maćka: w jakdojade „zawsze trzeba wyszukiwać ten sam adres”, pasek „nie zapamiętuje, że szukałem
1 dnia 30 razy jedną trasę”, a podpowiedź pojawia się dopiero po wpisaniu dokładnego adresu – „nie działa
jak na Google”. Chce **zaznaczyć kolorową pinezkę na mapie**, która zostaje, dopóki jej nie usunie,
i od razu widzieć trasy od miejsca, w którym jest, do pinezki.

Cel nadrzędny aplikacji (bez zmian): łatwe poruszanie się po Poznaniu ze **wszystkimi** opcjami.
Ta zmiana ma sprawić, że **trasa do miejsca, w które jedziesz, jest jednym stuknięciem**, bez ponownego wpisywania.

## Cele
1. **Wyszukiwarka z pamięcią** – jedno pole na przystanki, pinezki/miejsca i adresy Poznania. To, co już
   wybierałeś, jest na górze (często + niedawno); podpowiedzi po **początku słowa**, bez polskich znaków i wielkości liter.
2. **Adresy Poznania** – ulica + numer, wyszukiwane w telefonie, bez wysyłania wpisywanego tekstu gdziekolwiek.
3. **Mapa z pinezkami** – nowa zakładka; kolorowe pinezki zostają do usunięcia; stuknięcie → wszystkie opcje
   od Ciebie do pinezki (bezpośrednio, z przesiadką, pieszo).

## Nie-cele
- Szukanie po nazwach lokali i obiektów („Stary Browar”, „klub X”) – tylko adresy i przystanki. Można dodać później z OSM.
- Adresy poza miastem Poznań (Swarzędz, Luboń, Suchy Las…).
- Nawigacja zakręt po zakręcie, prawdziwa trasa piesza po ulicach.
- Synchronizacja między urządzeniami (jest eksport/import pliku).
- Pełna „Mapa dojazdu” (kropki przystanków z liniami do celu, rozpisane przesiadki dla całego miasta) – osobny etap.
- Pamięć tras w innych miastach (odłożona).

## Anty-cele (porażka, nawet gdyby „działało”)
- Wpisywany tekst, historia albo lokalizacja opuszczają telefon.
- Pierwsze uruchomienie aplikacji robi się cięższe – adresy mają się wczytać dopiero przy pierwszym wyszukiwaniu.
- Podpowiedzi nie nadążają za pisaniem na telefonie.
- Awaria serwera z adresami psuje codzienną aktualizację rozkładu.
- Pinezka i „Miejsce” jako dwie prawie takie same rzeczy, które trzeba osobno ogarniać.

## Ograniczenia
- Statyczna strona (GitHub Pages) + Worker tylko do danych na żywo; żadnego nowego serwera.
- Zewnętrzne zapytania z telefonu: tylko kafelki mapy OSM (jak dziś) i Worker. Adresy pobiera wyłącznie CI.
- Kod bez zależności (jak dotąd), Leaflet 1.9.4 już jest w `app/vendor/`.
- Pliki źródłowe ≤ 800 linii: `app.js` ma dziś 1241, więc **nowy kod idzie do nowych modułów**, a `app.js` nie może urosnąć.
- Zasady z CLAUDE.md: plan zatwierdzony przed kodem, testy, Playwright (desktop + mobile, zero błędów konsoli),
  `verification-loop` i `code-reviewer` przed oddaniem.

## Podejścia

### Skąd adresy (sprawdzone 18.12.2026, źródła w logu sesji)
| | Na czym polega | Za | Przeciw |
|---|---|---|---|
| **A (wybrane)** | lista adresów Poznania z państwowego rejestru **PRG (GUGiK)** budowana w CI i wbudowana w aplikację | podpowiedzi w trakcie pisania bez limitów; offline; nikt nie widzi wpisów; dane „bezpłatnie i do dowolnego wykorzystania” | ok. 0,3–0,4 MB do pobrania (raz, przy pierwszym wyszukiwaniu); tylko miasto Poznań |
| B | Nominatim / Photon w trakcie pisania | zero danych w aplikacji | Nominatim **zabrania** autouzupełniania; publiczny Photon tylko „okazjonalnie”; obie usługi widzą wpisy i IP |
| C | GUGiK UUG online | oficjalne dane | brak regulaminu i limitów; zwraca jedno dopasowanie; myli się bez polskich znaków („Polwiejska” → „Podmiejska”) |

Rachunek rozmiaru dla A: 63 087 adresów × ok. 18 B ≈ 1,15 MB surowo; po spakowaniu 1,15 MB ÷ (3 do 4) ≈ **0,3–0,4 MB**
(cały rozkład to dziś ok. 0,17 MB po spakowaniu, czyli adresy ≈ 2× rozkład).

### Czym jest pinezka
| | Na czym polega | Za | Przeciw |
|---|---|---|---|
| **A (wybrane)** | pinezka = dzisiejsze **„Miejsce” z kolorem** | jedna lista; Dom/Praca też na mapie i w kolorach; sekcje działają bez zmian | trzeba dodać kolor do istniejących miejsc |
| B | osobny typ „pinezka” obok miejsc | pinezka może być „lżejsza” | dwie prawie takie same rzeczy – anty-cel |

### Kolejność wdrożenia (zatwierdzona)
1. **„Pieszo”** (projekt z 1.12 bez zmian) – wiersz pieszo pojawi się też przy pinezkach.
2. **Wyszukiwarka z pamięcią + adresy** – pinezki będą wbijane m.in. przez wyszukiwarkę.
3. **Mapa z pinezkami**.

## Jak działa

### 1. Wyszukiwarka
**Gdzie:** zakładka „Przystanki” zmienia nazwę na **„Szukaj”**; to samo pole jest na górze mapy, w „Dokąd?” na tablicy
przystanku i w okienku wyboru (dziś „Wybierz przystanek” w sekcji i w miejscu).

**Co znajduje:** (1) historia, (2) pinezki/miejsca, (3) zespoły przystanków, (4) ulice i adresy Poznania.

**Dopasowanie:** każde wpisane słowo musi być **początkiem któregoś słowa** w nazwie (w dowolnej kolejności),
bez polskich znaków i wielkości liter (istniejąca funkcja `normalize`). Słowo zaczynające się cyfrą dopasowuje numer domu.
Przykład: „pol 4” → słowa „pol”, „4” → „Półwiejska 42” (znormalizowane „polwiejska 42”): „pol” to początek „polwiejska” ✓,
„4” to początek „42” ✓. Przystanki zachowują dzisiejsze dopasowanie fragmentu w środku słowa jako ostatni poziom
(„aponiera” nadal znajdzie Rondo Kaponiera).

**Kolejność podpowiedzi:** najpierw pasujące pozycje z historii (najwyżej 5), potem pinezki, przystanki, adresy (razem ok. 12).
Historia według wyniku „często i niedawno”:

> wynik = suma po zapamiętanych użyciach z 0,5^(wiek w dniach ÷ 7) – każde użycie „waży” 1 dziś, ½ po tygodniu, ¼ po dwóch.
>
> Przykład: Półwiejska 42 wybrana dziś 30 razy → 30 × 0,5^0 = 30 × 1 = **30**.
> Polna 5 wybrana 10 razy dwa tygodnie temu → 10 × 0,5^(14 ÷ 7) = 10 × 0,25 = **2,5**.
> Po wpisaniu „p” Półwiejska 42 jest pierwsza.

**Puste pole:** pod polem skróty do 5 pozycji z najwyższym wynikiem („Ostatnio”).

**Co zapisuje się w historii:** to, co **wybrałeś** z podpowiedzi (przystanek, pinezka, adres) oraz otwarcie tras pinezki.
Zapisujemy cel, nie parę „skąd–dokąd” (start to prawie zawsze „tu, gdzie jestem”). Pozycja adresu w historii
pamięta współrzędne, więc działa od razu, zanim wczyta się lista adresów.

**Pamięć:** tylko w telefonie (`localStorage`, jak reszta stanu, przechodzi przez `normalizeState`). Najwyżej 30 ostatnich użyć
na pozycję i 200 pozycji (wypadają te z najniższym wynikiem). Usunięcie: ✕ przy pozycji z historii oraz
„Wyczyść historię wyszukiwania” w Ustawieniach. Pozycja pinezki znika razem z pinezką.

### 2. Adresy Poznania
- **Źródło:** PRG – punkty adresowe dla gminy Poznań (`ID_GMINY = 3064011`, 63 087 punktów, 2 715 ulic, stan 18.12.2026),
  usługa WFS GUGiK „Krajowa Integracja Numeracji Adresowej”, warstwa `A07_Punkty_adresowe`, stronicowanie po 10 000.
  Współrzędne w EPSG:2180 → przeliczenie na WGS84 (o ile usługa nie poda od razu EPSG:4326).
- **CI:** nowy skrypt (osobny od rozkładu) buduje plik adresów z hashem w nazwie i wpisem w `meta.json`.
  Odświeżanie **najwyżej raz w tygodniu**; przy błędzie używa ostatniej dobrej kopii; gdy nie ma żadnej – publikacja
  idzie dalej bez adresów, a aplikacja chowa adresy (podpowiedź „Adresy chwilowo niedostępne”).
  **Rozkład nigdy nie przestaje się publikować przez adresy.**
- **Kontrola danych:** liczba adresów 50 000–90 000, każda współrzędna w prostokącie Poznania (szer. 52,25–52,55, dł. 16,70–17,10),
  inaczej plik odrzucony (zostaje poprzednia kopia).
- **W aplikacji:** plik wczytywany przy pierwszym wejściu w pole wyszukiwania, potem z pamięci podręcznej (offline).
  Do tego czasu działają historia, pinezki i przystanki. Ulica bez numeru → jeden wiersz „Półwiejska” („ulica – wpisz numer”);
  wybranie go wpisuje „Półwiejska ” do pola i czeka na numer (zmiana: środek długiej ulicy dawałby złe przystanki i czasy);
  numer z literą („2A”) dopasowuje się po początku („2” podpowiada 2, 2A, 2B…).
- **Atrybucja:** w stopce i „O aplikacji”: „Adresy: Państwowy Rejestr Granic – GUGiK”.

### 3. Mapa z pinezkami
- **Zakładka „Mapa”** (druga od lewej): pełnoekranowa mapa OSM, Twoja kropka GPS (gdy jest zgoda), wszystkie pinezki
  jako kolorowe kółka z pierwszą literą nazwy (litera = czytelność w słońcu i dla osób słabiej rozróżniających kolory).
- **Wbijanie:** przytrzymanie palca na mapie **albo** przycisk „+” i stuknięcie **albo** wybór adresu/przystanku z pola
  na górze mapy (mapa przesuwa się tam i pokazuje „Wbij pinezkę tutaj”). Otwiera się małe okienko:
  nazwa (podpowiedziana), **8 kolorów**, „Pokaż też na ekranie Trasy” (domyślnie wyłączone), Zapisz/Anuluj.
- **Podpowiedziana nazwa:** najbliższy adres do 40 m („Półwiejska 42”), inaczej najbliższy przystanek do 300 m
  („przy: Rondo Kaponiera”), inaczej „Pinezka N”.
- **Stuknięcie pinezki:** okienko od dołu z nazwą i kolorem, polem „Skąd: Moja lokalizacja ▾” (można wybrać miejsce lub
  przystanek, np. gdy GPS nie działa) i **wszystkimi opcjami** jak w sekcji: bezpośrednio, z przesiadką, pieszo, na żywo.
  Przyciski: „Przypnij na Trasy” / „Odepnij”, „Edytuj” (nazwa, kolor, przesunięcie punktu), „Usuń”.
- **Usuń:** potwierdzenie; jak dziś – razem z sekcjami, które używają tej pinezki.
- **Istniejące miejsca** dostają domyślny kolor (bursztynowy, kolor aplikacji). Na ekranie „Trasy” sekcja z celem-pinezką
  ma kropkę w jej kolorze.

### 4. Nowy rodzaj punktu „adres”
Cel lub start może być też punktem z adresu (`{ type: 'point', lat, lon, label }`), np. „Dokąd?” na tablicy przystanku
albo cel sekcji wybrany z wyszukiwarki. Liczony jak miejsce (przystanki w promieniu). Walidowany w `normalizeState`.

## Prywatność i zgodność
- Polityka prywatności: dopisać historię wyszukiwania (tylko w telefonie) i to, że lista adresów pochodzi z naszej strony,
  a wpisywany tekst nigdzie nie wychodzi.
- Atrybucja PRG (regulamin geoportalu wymaga podania źródła) i OSM (mapa, jak dziś).

## Jak sprawdzimy, że działa
1. Po 30 wyborach „Półwiejska 42” dziś i 10 wyborach „Polna 5” dwa tygodnie temu wpisanie „p” daje Półwiejską 42 na górze.
2. „swiety marcin 8” znajduje „Święty Marcin 80”; „pol 4” znajduje „Półwiejska 42”; „aponiera” nadal znajduje Rondo Kaponiera.
3. Mapa: przytrzymanie → Zapisz → pinezka jest; po ponownym uruchomieniu nadal jest; stuknięcie → opcje od GPS z wierszem „Pieszo”;
   Usuń → znika razem z sekcją.
4. Gdy serwer adresów nie odpowiada w CI → publikacja rozkładu przechodzi, aplikacja działa bez adresów.
5. W zakładce Sieć: przy wpisywaniu nie ma żadnych zapytań poza naszą stroną; ogólnie tylko kafelki OSM i Worker.
6. Podpowiedzi przeliczają się w ≤ 50 ms na wciśnięcie klawisza (pomiar w Node na prawdziwym pliku: cel ≤ 10 ms).
7. Playwright: zrzuty desktop + mobile wszystkich nowych widoków, zero błędów w konsoli.

## Decyzje wykonawcy (moje, do sprawdzenia przez Maćka przy planie)
- Zakładka „Przystanki” → „Szukaj”; „Mapa” jako druga zakładka (razem 5).
- Wzór „często i niedawno” z połówką co 7 dni; limity 30 użyć / 200 pozycji / 5 z historii w podpowiedziach.
- Pinezki z mapy domyślnie **nie** trafiają na ekran Trasy (od tego jest „Przypnij”); „+ Miejsce” z ekranu Trasy zostaje
  z zaznaczonym „Utwórz sekcję”, jak dziś.
- Przycisk „+” obok przytrzymania (przytrzymanie jest niewidoczne dla nowych osób).
- Kropki przystanków na mapie – dopiero w etapie „Mapa dojazdu”, nie teraz.
- Adresy odświeżane raz w tygodniu (adresy zmieniają się rzadko).

## Zostawione wykonawcy
- Podział na moduły (np. czysta logika wyszukiwania i wyniku, adresy, widok mapy) i zakres wydzielenia z `app.js`.
- Dokładny format pliku adresów (np. ulice + płaskie listy numerów z deltami współrzędnych).
- Sposób przeliczenia EPSG:2180 → WGS84 (zapytanie w 4326 albo własne przeliczenie z testem na znanych punktach, błąd ≤ 1 m).
- Obsługa przedrostków ulic („ul.” pomijane w wyświetlaniu i dopasowaniu; „os.”, „al.”, „pl.”, „rondo” zostają).
- Dokładne odcienie 8 kolorów (rozróżnialne na kafelkach OSM w obu motywach, kontrast litery).
- Pamięć podręczna adresów w CI (np. klucz na tydzień).

## Ryzyka
- **Usługa GUGiK może nie przyjmować zapytań z serwerów GitHuba (zagraniczne IP)** – pierwsze zadanie planu to próba z CI.
  Zapas: adresy z OSM przez Overpass (67 539 obiektów z numerem w granicach Poznania; licencja ODbL – wtedy atrybucja
  „© współtwórcy OpenStreetMap” i plik adresów na ODbL). Plik GEOPOZ miasta – tylko po sprawdzeniu licencji.
- Przytrzymanie palca na mapie w różnych przeglądarkach mobilnych – dlatego jest też przycisk „+”.
- Rozmiar `app.js` – bez wydzielenia modułów nowe funkcje przekroczą limit jeszcze bardziej.
