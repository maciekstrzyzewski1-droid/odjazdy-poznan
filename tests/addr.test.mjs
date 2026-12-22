import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalize } from '../app/engine.js';
import { packAddr, validateAddr, countSkipped } from '../scripts/lib/addr-pack.mjs';
import { decodeAddr, searchAddr, nearestAddr, queryVariants } from '../app/addr.js';
import { prgUrl, parsePrgPage } from '../scripts/lib/prg.mjs';
import { run, checkAddr, fetchAllPoints } from '../scripts/build-addr.mjs';
const P = (street, hn, lat, lon) => ({ street, hn, lat, lon });
const PTS = [P('Półwiejska', '2', 52.4031, 16.9301), P('Półwiejska', '2a', 52.4030, 16.9302), P('Półwiejska', '42', 52.4002, 16.9268),
  P('Półwiejska', '44', 52.4000, 16.9266), P('Polna', '5', 52.4180, 16.8930), P('3 Maja', '12', 52.4080, 16.9230),
  P('3 Maja', '1', 52.4085, 16.9235), P('Święty Marcin', '80', 52.4075, 16.9180), P('Święty Marcin', '8', 52.4079, 16.9290),
  P(null, '27', 52.4090, 16.9350)];
const idx = decodeAddr(packAddr(PTS, '2026-12-19T00:00:00Z'));
const q = (s) => searchAddr(idx, normalize(s).split(' ').filter(Boolean)).map((h) => h.label || h.name);

test('pakowanie: pomija adres bez ulicy, współrzędne ±1,2 m', () => {
  assert.equal(idx.count, 9);
  const h = searchAddr(idx, ['polwiejska', '42'])[0];
  assert.ok(Math.abs(h.lat - 52.4002) < 1.1e-5 && Math.abs(h.lon - 16.9268) < 1.1e-5);
});
test('szukanie: początki słów, bez polskich znaków, numer na końcu', () => {
  assert.deepEqual(q('pol 4'), ['Półwiejska 42', 'Półwiejska 44']);
  assert.deepEqual(q('swiety marcin 8'), ['Święty Marcin 8', 'Święty Marcin 80']);
  assert.deepEqual(q('3 maja 12'), ['3 Maja 12']);
  assert.deepEqual(q('polwiejska 2'), ['Półwiejska 2', 'Półwiejska 2a']);
  assert.deepEqual(q('3 maja'), ['3 Maja']);
  assert.deepEqual(q('pol'), ['Polna', 'Półwiejska']);
  assert.deepEqual(q('xyz 1'), []);
});
test('numery porównywane bez względu na wielkość liter', () => {
  const up = decodeAddr(packAddr([P('Kosińskiego', '12A', 52.40, 16.90), P('Kosińskiego', '24', 52.41, 16.91)], 'x'));
  assert.deepEqual(searchAddr(up, ['kosinskiego', '12a']).map((h) => h.label), ['Kosińskiego 12A']);
});
test('ulica: liczba adresów i punkt środkowy', () => {
  const h = searchAddr(idx, ['polwiejska'])[0];
  assert.equal(h.kind, 'street');
  assert.equal(h.n, 4);
  // średnia czterech punktów Półwiejskiej
  assert.ok(Math.abs(h.lat - (52.4031 + 52.4030 + 52.4002 + 52.4000) / 4) < 1.1e-5);
  assert.ok(Math.abs(h.lon - (16.9301 + 16.9302 + 16.9268 + 16.9266) / 4) < 1.1e-5);
});

// Druga fikstura: kolejność ulic i numerów, numer będący też początkiem słowa ulicy, numer z ukośnikiem.
const PTS2 = [P('Marcinkowskiego', '1', 52.4060, 16.9200), P('Aleja Marcina', '3', 52.4070, 16.9210),
  P('3 Maja', '30', 52.4081, 16.9231), P('3 Maja', '3', 52.4080, 16.9230), P('3 Maja', '1', 52.4085, 16.9235),
  P('Polna', '14', 52.4180, 16.8930), P('Półwiejska', '12/14', 52.4019, 16.9289), P('Półwiejska', '12', 52.4020, 16.9290),
  P('Półwiejska', '1', 52.4031, 16.9301)];
const idx2 = decodeAddr(packAddr(PTS2, 'x'));
const q2 = (s, limit) => searchAddr(idx2, normalize(s).split(' ').filter(Boolean), limit).map((h) => h.label || h.name);

test('szukanie: najpierw ulice, których nazwa zaczyna się od zapytania, potem alfabetycznie', () => {
  assert.deepEqual(q2('marcin'), ['Marcinkowskiego', 'Aleja Marcina']);
});
test('szukanie: „3 maja 3” – wiersz ulicy i numery (drugie „3” to numer)', () => {
  assert.deepEqual(q2('3 maja 3'), ['3 Maja', '3 Maja 3', '3 Maja 30']);
  assert.deepEqual(q2('3 maja'), ['3 Maja']);
});
test('szukanie: numer dokładny przed numerami od niego się zaczynającymi, potem kolejność ulic i numerów', () => {
  assert.deepEqual(q2('pol 1'), ['Półwiejska 1', 'Polna 14', 'Półwiejska 12', 'Półwiejska 12/14']);
});
test('szukanie: numer z ukośnikiem znajduje się także po wpisaniu ukośnika', () => {
  assert.deepEqual(q2('polwiejska 12'), ['Półwiejska 12', 'Półwiejska 12/14']);
  assert.deepEqual(q2('polwiejska 12/1'), ['Półwiejska 12/14']);
});
test('szukanie: limit wyników', () => {
  assert.deepEqual(q2('pol 1', 2), ['Półwiejska 1', 'Polna 14']);
  assert.deepEqual(q2('3 maja 3', 2), ['3 Maja', '3 Maja 3']);
  assert.deepEqual(q2('m', 1), ['Marcinkowskiego']);
});
test('szukanie: sam numer bez ulicy nic nie daje', () => {
  assert.deepEqual(q('12'), []);
  assert.deepEqual(q2('12'), []);
  // „3” jest początkiem słowa ulicy „3 Maja”, więc to wiersz ulicy, a nie numer
  assert.deepEqual(q2('3'), ['3 Maja']);
});

// Trzecia fikstura: numery z literą i ukośnikiem, ulice z liczbą w nazwie, ulica o dwóch słowach na tę samą literę.
const PTS3 = ['2', '2/4', '2/4a', '4', '24', '40'].map((hn, i) => P('23 Lutego', hn, 52.41 + i * 1e-3, 16.93))
  .concat(['4', '46', '46a', '46A/1', '46b', '460'].map((hn, i) => P('Jana Henryka Dąbrowskiego', hn, 52.42 + i * 1e-3, 16.90)))
  .concat([P('Dywizjonu 303', '30', 52.43, 16.95), P('Dywizjonu 303', '3', 52.44, 16.95), P('Jana i Jędrzeja Śniadeckich', '1', 52.45, 16.90)]);
const idx3 = decodeAddr(packAddr(PTS3, 'x'));
const q3 = (s, limit) => searchAddr(idx3, normalize(s).split(' ').filter(Boolean), limit).map((h) => h.label || h.name);

test('szukanie: numer z literą wpisaną po spacji', () => {
  assert.deepEqual(q3('dąbrowskiego 46 a'), ['Jana Henryka Dąbrowskiego 46a', 'Jana Henryka Dąbrowskiego 46A/1']);
  assert.deepEqual(q3('dąbrowskiego 46 a'), q3('dąbrowskiego 46a'));
  assert.deepEqual(q3('23 lutego 2/4 a'), ['23 Lutego 2/4a']);
  assert.deepEqual(q3('dąbrowskiego 46 c'), []);   // takiego numeru nie ma
  assert.deepEqual(q3('dąbrowskiego 4 6'), []);    // odstęp między cyframi to nie jeden numer („46”)
});
test('szukanie: numer z ukośnikiem na ulicy z liczbą w nazwie', () => {
  assert.deepEqual(q3('23 lutego 2/4'), ['23 Lutego 2/4', '23 Lutego 2/4a']);
  assert.deepEqual(q3('23 lutego 2'), ['23 Lutego', '23 Lutego 2', '23 Lutego 2/4', '23 Lutego 2/4a', '23 Lutego 24']);
});
test('szukanie: przy podziale na ulicę i numer jedno słowo ulicy odpowiada tylko jednemu słowu zapytania', () => {
  assert.deepEqual(q3('dywizjonu 303'), ['Dywizjonu 303']);
  assert.deepEqual(q3('dywizjonu 303 3'), ['Dywizjonu 303', 'Dywizjonu 303 3', 'Dywizjonu 303 30']);
  assert.deepEqual(q3('j ja 1'), ['Jana i Jędrzeja Śniadeckich 1']); // „j” nie zabiera słowa, którego potrzebuje dłuższe „ja”
  assert.deepEqual(q3('jan jan 1'), []);
});

// Czwarta fikstura: w PRG nazwy ulic są bez „ul.”, „os.”, „al.” i „pl.” („Lecha”, „Wolności”), ale bywa pełne „Aleje …”.
const PTS4 = [P('Lecha', '12', 52.39, 16.97), P('Lecha', '1', 52.391, 16.97), P('Półwiejska', '42', 52.4002, 16.9268),
  P('Niepodległości', '10', 52.41, 16.92), P('Wolności', '5', 52.408, 16.925), P('Aleje Karola Marcinkowskiego', '1', 52.407, 16.924),
  P('Karola Marcinkowskiego', '1', 52.3, 16.8), P('28 Czerwca 1956 r.', '1', 52.39, 16.91), P('28 Czerwca 1956 r.', '100', 52.38, 16.91),
  P('Poznańska', '7', 52.41, 16.9), P('Osinowa', '3', 52.42, 16.9)];
const idx4 = decodeAddr(packAddr(PTS4, 'x'));
const q4 = (s, limit) => searchAddr(idx4, normalize(s).split(' ').filter(Boolean), limit).map((h) => h.label || h.name);

test('szukanie: „os.”, „ul.”, „al.”, „pl.” na początku i „Poznań” na końcu nie przeszkadzają', () => {
  assert.deepEqual(q4('os. lecha 12'), ['Lecha 12']);
  assert.deepEqual(q4('osiedle lecha 12'), ['Lecha 12']);
  assert.deepEqual(q4('os lecha'), ['Lecha']);
  assert.deepEqual(q4('ul. półwiejska 42'), ['Półwiejska 42']);
  assert.deepEqual(q4('ulica półwiejska 42'), ['Półwiejska 42']);
  assert.deepEqual(q4('al. niepodległości 10'), ['Niepodległości 10']);
  assert.deepEqual(q4('aleja niepodległości 10'), ['Niepodległości 10']);
  assert.deepEqual(q4('pl. wolności 5'), ['Wolności 5']);
  assert.deepEqual(q4('plac wolności 5'), ['Wolności 5']);
  assert.deepEqual(q4('półwiejska 42, poznań'), ['Półwiejska 42']);
  assert.deepEqual(q4('półwiejska 42 poznan'), ['Półwiejska 42']);
  assert.deepEqual(q4('ul. Półwiejska 42, Poznań'), ['Półwiejska 42']);
});
test('szukanie: bez słowa „aleje”/„poznań” dopiero wtedy, gdy pełne zapytanie nic nie znajduje', () => {
  assert.deepEqual(q4('Aleje Karola Marcinkowskiego 1'), ['Aleje Karola Marcinkowskiego 1']);
  assert.deepEqual(q4('al. karola marcinkowskiego 1'), ['Aleje Karola Marcinkowskiego 1']);
  assert.deepEqual(q4('poznań'), ['Poznańska']);
  assert.deepEqual(q4('ul. poznań'), ['Poznańska']); // w trakcie pisania „ul. Poznańska”
  assert.deepEqual(q4('os'), ['Osinowa']);
  assert.deepEqual(q4('ul. nieznana 5'), []);
});
test('queryVariants: kolejność prób, nigdy pusta lista słów', () => {
  assert.deepEqual(queryVariants(['lecha', '12']), [['lecha', '12']]);
  assert.deepEqual(queryVariants(['os', 'lecha', 'poznan']), [['os', 'lecha', 'poznan'], ['lecha', 'poznan'], ['os', 'lecha'], ['lecha']]);
  assert.deepEqual(queryVariants(['ul']), [['ul']]);
  assert.deepEqual(queryVariants(['ul', 'poznan']), [['ul', 'poznan'], ['poznan'], ['ul']]);
  assert.deepEqual(queryVariants(['poznan']), [['poznan']]);
  assert.deepEqual(queryVariants([]), []);
});
test('szukanie: ulica z liczbami w nazwie – z numerem na końcu widać wiersz ulicy i adresy', () => {
  assert.deepEqual(q4('28 czerwca 1956 r 1'), ['28 Czerwca 1956 r.', '28 Czerwca 1956 r. 1', '28 Czerwca 1956 r. 100']);
});
test('każdy adres z fikstur, wpisany w całości, znajduje sam siebie', () => {
  for (const [index, points] of [[idx, PTS], [idx2, PTS2], [idx3, PTS3], [idx4, PTS4]]) {
    for (const { street, hn } of points.filter((p) => p.street)) {
      const label = `${street} ${hn}`;
      assert.equal(searchAddr(index, normalize(label).split(' ')).find((h) => h.kind === 'addr').label, label); // nad nim najwyżej wiersze ulic
    }
  }
});
test('najbliższy adres w promieniu', () => {
  assert.equal(nearestAddr(idx, 52.40021, 16.92682, 40).label, 'Półwiejska 42');
  assert.equal(nearestAddr(idx, 52.30, 16.80, 40), null);
});
test('walidacja pliku', () => {
  assert.deepEqual(validateAddr(packAddr(PTS, 'x'), { min: 1, max: 100 }), []);
  assert.equal(validateAddr(packAddr(PTS, 'x')).length > 0, true);              // za mało adresów
  assert.equal(validateAddr(packAddr([P('A', '1', 50.0, 16.9)], 'x'), { min: 1 }).length > 0, true); // poza Poznaniem
});
test('validateAddr: nieskończona współrzędna nie przechodzi cicho', () => {
  const pts = [P('Polna', '1', 52.41, 16.90), P('Polna', '2', NaN, 16.90), P('Polna', '3', 52.43, 16.90)];
  const file = packAddr(pts, 'x');
  assert.equal(file.count, 2);
  assert.deepEqual(validateAddr(file, { min: 1, max: 10 }), []);
  const bad = JSON.parse(JSON.stringify({ ...file, pts: [['1', 1000, 0, '2', NaN, NaN, '3', 2000, 0]] }));
  assert.ok(validateAddr(bad, { min: 1, max: 10 }).length > 0);
  assert.ok(validateAddr(packAddr([P('Polna', '1', 53.5, 16.9)], 'x'), { min: 1, max: 10 }).length > 0);
});
test('validateAddr: zepsuta struktura pliku → lista błędów, nigdy wyjątek', () => {
  const good = packAddr(PTS, 'x');
  const broken = {
    null: null, napis: 'x', pusty: {}, 'zła wersja': { ...good, v: 2 },
    'streets nie tablica': { ...good, streets: 'Polna' }, 'pts nie tablica': { ...good, pts: null },
    'pts krótsze niż streets': { ...good, pts: good.pts.slice(1) },
    'wpis pts nie tablica': { ...good, pts: [...good.pts.slice(1), 'x'] },
    'trójki niepełne': { ...good, pts: [[...good.pts[0], '9'], ...good.pts.slice(1)] },
    'count niezgodny': { ...good, count: good.count + 1 },
    'nazwa ulicy nie napis': { ...good, streets: [5, ...good.streets.slice(1)] },
  };
  for (const [name, file] of Object.entries(broken)) {
    let errors;
    assert.doesNotThrow(() => { errors = validateAddr(file, { min: 1, max: 100 }); }, name);
    assert.ok(Array.isArray(errors) && errors.length > 0, name);
  }
});
test('pakowanie: adres z ulicą, ale bez numeru, jest pomijany i liczony', () => {
  const pts = [P('Polna', '1', 52.41, 16.90), P('Polna', null, 52.42, 16.90), P('Polna', '', 52.43, 16.90),
    P(null, '5', 52.40, 16.90), P('Polna', '7', NaN, 16.90)];
  const file = packAddr(pts, 'x');
  assert.equal(file.count, 1);
  assert.deepEqual(validateAddr(file, { min: 1, max: 10 }), []);
  assert.deepEqual(countSkipped(pts), { noStreet: 1, noNumber: 2, noCoords: 1 });
});

// Prawdziwa odpowiedź WFS GUGiK (20.12.2026, z PROPERTYNAME), podzielona na wiersze; w drugim punkcie usunięta nazwa ulicy.
const PRG_PAGE = `<?xml version="1.0" encoding="UTF-8"?><wfs:FeatureCollection xmlns:xs="http://www.w3.org/2001/XMLSchema" \
xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:adresyUlice="https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej" \
xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" numberMatched="63087" numberReturned="2" \
timeStamp="2026-12-20T00:50:00.468Z" xsi:schemaLocation="http://www.opengis.net/wfs/2.0 http://schemas.opengis.net/wfs/2.0/wfs.xsd \
https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej/adresyUlice/wfs?service=WFS&amp;version=2.0.0&amp;request=DescribeFeatureType&amp;typeName=adresyUlice%3AA07_Punkty_adresowe \
http://www.opengis.net/gml/3.2 http://schemas.opengis.net/gml/3.2.1/gml.xsd">
<wfs:boundedBy><gml:Envelope srsDimension="2" srsName="urn:ogc:def:crs:EPSG::4326"><gml:lowerCorner>52.38910298 16.91415935</gml:lowerCorner><gml:upperCorner>52.38914039 16.91459818</gml:upperCorner></gml:Envelope></wfs:boundedBy>
<wfs:member><adresyUlice:A07_Punkty_adresowe gml:id="A07_Punkty_adresowe.6974409">
<gml:boundedBy><gml:Envelope srsName="urn:ogc:def:crs:EPSG::4326" srsDimension="2"><gml:lowerCorner>52.38914039 16.91415935</gml:lowerCorner><gml:upperCorner>52.38914039 16.91415935</gml:upperCorner></gml:Envelope></gml:boundedBy>
<adresyUlice:NAZWA_GMINY>Poznań</adresyUlice:NAZWA_GMINY><adresyUlice:ID_GMINY>3064011</adresyUlice:ID_GMINY><adresyUlice:NAZWA_MIEJSCOWOSCI>Poznań</adresyUlice:NAZWA_MIEJSCOWOSCI>
<adresyUlice:NAZWA_ULICY>Antoniego Kosińskiego</adresyUlice:NAZWA_ULICY><adresyUlice:NUMER_PORZADKOWY>24</adresyUlice:NUMER_PORZADKOWY>
<adresyUlice:ID_IIP>PL.PZGIK.200.PRG_5614820d-e74a-4435-b4c8-69f4deb13070_2026-05-15T08:06:53+02:00</adresyUlice:ID_IIP>
<adresyUlice:GEOMETRIA><gml:Point srsName="urn:ogc:def:crs:EPSG::4326" srsDimension="2" gml:id="A07_Punkty_adresowe.6974409.GEOMETRIA"><gml:pos>52.38914039 16.91415935</gml:pos></gml:Point></adresyUlice:GEOMETRIA>
</adresyUlice:A07_Punkty_adresowe></wfs:member>
<wfs:member><adresyUlice:A07_Punkty_adresowe gml:id="A07_Punkty_adresowe.6974432">
<gml:boundedBy><gml:Envelope srsName="urn:ogc:def:crs:EPSG::4326" srsDimension="2"><gml:lowerCorner>52.38910298 16.91459818</gml:lowerCorner><gml:upperCorner>52.38910298 16.91459818</gml:upperCorner></gml:Envelope></gml:boundedBy>
<adresyUlice:NAZWA_GMINY>Poznań</adresyUlice:NAZWA_GMINY><adresyUlice:ID_GMINY>3064011</adresyUlice:ID_GMINY><adresyUlice:NAZWA_MIEJSCOWOSCI>Poznań</adresyUlice:NAZWA_MIEJSCOWOSCI>
<adresyUlice:NUMER_PORZADKOWY>25</adresyUlice:NUMER_PORZADKOWY>
<adresyUlice:ID_IIP>PL.PZGIK.200.PRG_c667bce9-e8da-48db-8cc2-6641371ff142_2026-05-15T08:06:53+02:00</adresyUlice:ID_IIP>
<adresyUlice:GEOMETRIA><gml:Point srsName="urn:ogc:def:crs:EPSG::4326" srsDimension="2" gml:id="A07_Punkty_adresowe.6974432.GEOMETRIA"><gml:pos>52.38910298 16.91459818</gml:pos></gml:Point></adresyUlice:GEOMETRIA>
</adresyUlice:A07_Punkty_adresowe></wfs:member></wfs:FeatureCollection>`;

test('prgUrl: punkty adresowe Poznania w WGS84, strona od startIndex, tylko potrzebne pola', () => {
  assert.equal(prgUrl(10000, 5000), 'https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej?SERVICE=WFS&VERSION=2.0.0'
    + '&REQUEST=GetFeature&TYPENAMES=adresyUlice:A07_Punkty_adresowe&SRSNAME=urn:ogc:def:crs:EPSG::4326&CQL_FILTER=ID_GMINY%3D%273064011%27'
    + '&COUNT=5000&STARTINDEX=10000'
    + '&PROPERTYNAME=adresyUlice:NAZWA_ULICY,adresyUlice:NUMER_PORZADKOWY,adresyUlice:ID_IIP,adresyUlice:GEOMETRIA');
});
test('prgUrl: PRG_URL_OVERRIDE podmienia adres usługi (próba odporności)', () => {
  process.env.PRG_URL_OVERRIDE = 'http://127.0.0.1:9/';
  try {
    assert.ok(prgUrl(0, 5000).startsWith('http://127.0.0.1:9/?SERVICE=WFS&'));
  } finally {
    delete process.env.PRG_URL_OVERRIDE;
  }
});
test('parsePrgPage: liczba wszystkich punktów, UUID z ID_IIP, punkt bez ulicy', () => {
  const page = parsePrgPage(PRG_PAGE);
  assert.equal(page.matched, 63087);
  assert.equal(page.points.length, 2);
  assert.deepEqual(page.points[0], { uuid: '5614820d-e74a-4435-b4c8-69f4deb13070', street: 'Antoniego Kosińskiego', hn: '24', lat: 52.38914039, lon: 16.91415935 });
  assert.equal(page.points[1].street, null);
  assert.equal(page.points[1].uuid, 'c667bce9-e8da-48db-8cc2-6641371ff142');
});
test('parsePrgPage: punkt w innym układzie niż EPSG:4326 to błąd', () => {
  assert.throws(() => parsePrgPage(PRG_PAGE.replaceAll('urn:ogc:def:crs:EPSG::4326', 'urn:ogc:def:crs:EPSG::2180')));
  // obwiednie w 4326, ale sam punkt w 2180 – liczy się układ punktu
  assert.throws(() => parsePrgPage(PRG_PAGE.replaceAll('<gml:Point srsName="urn:ogc:def:crs:EPSG::4326"', '<gml:Point srsName="urn:ogc:def:crs:EPSG::2180"')));
});
test('parsePrgPage: encje XML w nazwie ulicy, bez podwójnego dekodowania', () => {
  const page = parsePrgPage(PRG_PAGE.replace('>Antoniego Kosińskiego<', '>Rondo &quot;Śródka&quot; &amp; &lt;Most&gt; &apos;A&apos; &amp;lt; &#211;&#x141;<'));
  assert.equal(page.points[0].street, 'Rondo "Śródka" & <Most> \'A\' &lt; ÓŁ');
});
test('parsePrgPage: brak liczby punktów → null; odpowiedź z wyjątkiem WFS → błąd', () => {
  assert.equal(parsePrgPage(PRG_PAGE.replace('numberMatched="63087"', 'numberMatched="unknown"')).matched, null);
  const report = '<?xml version="1.0" encoding="UTF-8"?><ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1" version="2.0.0">'
    + '<ows:Exception exceptionCode="NoApplicableCode"><ows:ExceptionText>Zbyt wiele zapyta&#324;</ows:ExceptionText></ows:Exception></ows:ExceptionReport>';
  assert.throws(() => parsePrgPage(report), /Zbyt wiele zapytań/);
});

// ---------- build-addr: pamięć, pobieranie, kopia zapasowa (bez sieci: pobieranie, zegar i log podstawione) ----------
const NOW = Date.parse('2026-12-20T12:00:00Z');
const DAY = 86_400_000;
const daysAgo = (d) => new Date(NOW - d * DAY).toISOString();
// ≥ 50 000 adresów (próg validateAddr) i Półwiejska, więc plik przechodzi tę samą kontrolę co w CI
const BIG_POINTS = [];
for (let s = 0; s < 500; s++) for (let n = 1; n <= 101; n++) BIG_POINTS.push(P(`Ulica ${s}`, String(n), 52.30 + s * 1e-4, 16.80 + n * 1e-4));
BIG_POINTS.push(P('Półwiejska', '42', 52.4002, 16.9268));
const NO_POLWIEJSKA = BIG_POINTS.filter((p) => p.street !== 'Półwiejska');
const BIG = packAddr(BIG_POINTS, daysAgo(30));
const failingFetch = async () => { throw new Error('PRG niedostępny'); };

// katalog tymczasowy z meta.json po build-data i (opcjonalnie) kopią adresów w pamięci
function sandbox(t, cacheFile = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-addr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'data'), cache = path.join(dir, 'cache'), ghOut = path.join(dir, 'github-output');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify({ version: 'x', files: { timetable: 'tt-x.json' } }, null, 2));
  if (cacheFile) {
    fs.mkdirSync(cache);
    fs.writeFileSync(path.join(cache, 'addr.json'), JSON.stringify(cacheFile));
  }
  const lines = [];
  const log = { log: (...a) => lines.push(a.join(' ')), warn: (...a) => lines.push(a.join(' ')) };
  return {
    opt: { out, cache, maxAgeDays: 7 }, lines,
    deps: (fetchAll) => ({ fetchAll, now: () => NOW, log, githubOutput: ghOut }),
    meta: () => JSON.parse(fs.readFileSync(path.join(out, 'meta.json'), 'utf8')),
    ghOutput: () => fs.readFileSync(ghOut, 'utf8'),
  };
}

test('checkAddr: ta sama kontrola co w tests/data.test.mjs', () => {
  assert.deepEqual(checkAddr(BIG), []);
  assert.ok(checkAddr(packAddr(PTS, 'x')).length > 0); // za mało adresów
  assert.ok(checkAddr(packAddr(NO_POLWIEJSKA, 'x')).some((e) => e.includes('Półwiejska')));
});
test('build-addr: świeża kopia z pamięci – bez pobierania, fresh=false', async (t) => {
  const box = sandbox(t, { ...BIG, built: daysAgo(2) });
  let fetched = 0;
  const res = await run(box.opt, box.deps(async () => { fetched++; return BIG_POINTS; }));
  assert.equal(fetched, 0);
  assert.equal(res.fresh, false);
  assert.equal(box.meta().files.addr, res.published);
  assert.equal(box.meta().addr.built, daysAgo(2));
  assert.equal(box.ghOutput(), 'fresh=false\n');
});
test('build-addr: stara kopia + udane pobranie → nowy plik w pamięci i w meta.json, fresh=true', async (t) => {
  const box = sandbox(t, { ...BIG, built: daysAgo(8) });
  const res = await run(box.opt, box.deps(async () => [...BIG_POINTS, P('Półwiejska', '44', 52.4000, 16.9266)]));
  assert.equal(res.fresh, true);
  assert.deepEqual(box.meta().addr, { count: BIG.count + 1, built: daysAgo(0) });
  assert.equal(box.meta().files.timetable, 'tt-x.json');
  assert.equal(JSON.parse(fs.readFileSync(path.join(box.opt.cache, 'addr.json'), 'utf8')).built, daysAgo(0));
  assert.deepEqual(fs.readdirSync(box.opt.out).filter((f) => f.startsWith('addr-')), [res.published]);
  assert.equal(box.ghOutput(), 'fresh=true\n');
});
test('build-addr: nowej kopii nie da się zapisać w pamięci → publikacja, ale fresh=false', async (t) => {
  const box = sandbox(t);
  fs.writeFileSync(box.opt.cache, 'plik zamiast katalogu'); // mkdir pamięci się nie uda
  const res = await run(box.opt, box.deps(async () => BIG_POINTS));
  assert.equal(res.fresh, false);
  assert.equal(box.meta().addr.built, daysAgo(0));
  assert.ok(box.lines.some((l) => l.startsWith('Nie zapisano kopii')));
  assert.equal(box.ghOutput(), 'fresh=false\n');
});
test('build-addr: błąd pobierania + stara kopia → stara kopia z ostrzeżeniem, fresh=false', async (t) => {
  const box = sandbox(t, { ...BIG, built: daysAgo(30) });
  const res = await run(box.opt, box.deps(failingFetch));
  assert.equal(res.fresh, false);
  assert.equal(box.meta().addr.built, daysAgo(30));
  assert.ok(box.lines.some((l) => l.startsWith('::warning::Adresy z ostatniej dobrej kopii')));
  assert.equal(box.ghOutput(), 'fresh=false\n');
});
test('build-addr: błąd pobierania bez kopii → kończy się bez błędu (kod 0), meta.json bez zmian', async (t) => {
  const box = sandbox(t);
  const metaPath = path.join(box.opt.out, 'meta.json');
  const before = fs.readFileSync(metaPath);
  const res = await run(box.opt, box.deps(failingFetch)); // run kończy się bez wyjątku → CLI wychodzi z kodem 0
  assert.deepEqual(res, { published: null, fresh: false });
  assert.deepEqual(fs.readFileSync(metaPath), before);
  assert.deepEqual(fs.readdirSync(box.opt.out), ['meta.json']);
  assert.ok(box.lines.includes('::warning::Adresy niedostępne – publikacja bez adresów'));
  assert.equal(box.ghOutput(), 'fresh=false\n');
});
// zapas z repozytorium: serwer PRG bywa niedostępny z GitHub Actions, a pamięć Actions jest wtedy pusta
function withSeed(box, seedFile) {
  const seed = path.join(path.dirname(box.opt.out), 'zapas.json');
  fs.writeFileSync(seed, JSON.stringify(seedFile));
  return { ...box.opt, seed };
}
test('build-addr: błąd pobierania bez kopii w pamięci → zapas z repozytorium, fresh=false', async (t) => {
  const box = sandbox(t);
  const res = await run(withSeed(box, BIG), box.deps(failingFetch));
  assert.equal(res.fresh, false);
  assert.equal(box.meta().files.addr, res.published);
  assert.equal(box.meta().addr.built, daysAgo(30));
  assert.ok(box.lines.some((l) => l.startsWith('::warning::Adresy z zapasu w repozytorium')));
  assert.equal(fs.existsSync(path.join(box.opt.cache, 'addr.json')), false); // zapas nie udaje świeżej kopii
  assert.equal(box.ghOutput(), 'fresh=false\n');
});
test('build-addr: zapas nie wyprzedza ani pobrania, ani kopii z pamięci', async (t) => {
  const fetched = sandbox(t);
  await run(withSeed(fetched, BIG), fetched.deps(async () => BIG_POINTS));
  assert.equal(fetched.meta().addr.built, daysAgo(0));
  const cached = sandbox(t, { ...BIG, built: daysAgo(12) });
  await run(withSeed(cached, BIG), cached.deps(failingFetch));
  assert.equal(cached.meta().addr.built, daysAgo(12));
});
test('build-addr: uszkodzony albo brakujący zapas → publikacja bez adresów, bez błędu', async (t) => {
  const bad = sandbox(t);
  assert.equal((await run(withSeed(bad, packAddr(NO_POLWIEJSKA, daysAgo(1))), bad.deps(failingFetch))).published, null);
  const none = sandbox(t);
  assert.equal((await run({ ...none.opt, seed: path.join(none.opt.out, 'nie-ma.json') }, none.deps(failingFetch))).published, null);
});
test('zapas adresów w repozytorium przechodzi tę samą kontrolę co świeże pobranie', () => {
  const seed = JSON.parse(fs.readFileSync(new URL('../scripts/seed/addr.json', import.meta.url), 'utf8'));
  assert.deepEqual(checkAddr(seed), []);
});
test('build-addr: pobrane dane odrzucone przez kontrolę → stara kopia, fresh=false', async (t) => {
  for (const [name, points] of [['za mało adresów', PTS], ['bez Półwiejskiej', NO_POLWIEJSKA]]) {
    const box = sandbox(t, { ...BIG, built: daysAgo(8) });
    const res = await run(box.opt, box.deps(async () => points));
    assert.equal(res.fresh, false, name);
    assert.equal(box.meta().addr.built, daysAgo(8), name);
    assert.ok(box.lines.some((l) => l.includes('kontrola danych')), name);
    assert.equal(box.ghOutput(), 'fresh=false\n', name);
  }
});
test('build-addr: kopia w pamięci, która nie przechodzi kontroli, nie jest publikowana', async (t) => {
  const box = sandbox(t, packAddr(NO_POLWIEJSKA, daysAgo(1)));
  const res = await run(box.opt, box.deps(failingFetch));
  assert.equal(res.published, null);
  assert.ok(box.lines.some((l) => l.includes('odrzucona')));
  assert.equal(box.meta().files.addr, undefined);
});

// ---------- build-addr: łączny limit czasu pobierania (sieć i zegar podstawione) ----------
const MINUTE = 60_000;
const QUIET = { log: () => {}, warn: () => {} };

test('fetchAllPoints: po 15 minutach nie zaczyna kolejnej strony', async () => {
  let time = 0, calls = 0;
  const fetchImpl = async () => {
    calls++;
    time += 6 * MINUTE;
    return new Response(PRG_PAGE); // 63 087 punktów = 13 stron
  };
  await assert.rejects(fetchAllPoints({ fetchImpl, now: () => time, log: QUIET }), /strona od 15000: przekroczony łączny limit czasu/);
  assert.equal(calls, 3);
});
test('fetchAllPoints: HTTP 404 → jedno zapytanie; 503 → ponowienia po 5, 15 i 45 s', async () => {
  for (const [status, waits] of [[404, []], [503, [5_000, 15_000, 45_000]]]) {
    let time = 0, calls = 0;
    const slept = [];
    const fetchImpl = async () => { calls++; return new Response('', { status }); };
    const sleep = async (ms) => { slept.push(ms); time += ms; };
    await assert.rejects(fetchAllPoints({ fetchImpl, now: () => time, sleep, log: QUIET }), new RegExp(`strona od 0: HTTP ${status} dla https`));
    assert.deepEqual([calls, slept], [waits.length + 1, waits], String(status));
  }
});
test('fetchAllPoints: czas strony w logu liczy podstawiony zegar', async () => {
  let time = 0;
  const lines = [];
  const fetchImpl = async () => { time += 7_000; return new Response(PRG_PAGE.replace('numberMatched="63087"', 'numberMatched="2"')); };
  const points = await fetchAllPoints({ fetchImpl, now: () => time, log: { ...QUIET, log: (s) => lines.push(s) } });
  assert.equal(points.length, 2);
  assert.deepEqual(lines, ['  strona 1/1: 2 punktów (7 s)']);
});
test('fetchAllPoints: limit zapytania o stronę nie wychodzi poza łączny limit', async () => {
  let reads = 0, calls = 0;
  const now = () => (reads++ === 0 ? 0 : 15 * MINUTE - 20); // start, potem 20 ms do końca limitu
  const fetchImpl = (url, { signal }) => new Promise((resolve, reject) => {
    calls++;
    const hung = setTimeout(() => reject(new Error('zapytanie nie zostało przerwane')), 2000);
    signal.addEventListener('abort', () => { clearTimeout(hung); reject(signal.reason); });
  });
  await assert.rejects(fetchAllPoints({ fetchImpl, now, log: QUIET }), /strona od 0: .*timeout/);
  assert.equal(calls, 1);
});
