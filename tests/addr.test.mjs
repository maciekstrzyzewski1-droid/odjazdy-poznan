import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../app/engine.js';
import { packAddr, validateAddr } from '../scripts/lib/addr-pack.mjs';
import { decodeAddr, searchAddr, nearestAddr } from '../app/addr.js';
import { prgUrl, parsePrgPage } from '../scripts/lib/prg.mjs';
const P =(street, hn, lat, lon) => ({ street, hn, lat, lon });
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
