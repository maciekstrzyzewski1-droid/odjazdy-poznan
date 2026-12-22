// Położenie z przeglądarki: ciągły odczyt dla widoków i jednorazowy dla okna miejsca.
// Zgody (settings.gpsOk, settings.mapGpsOk) sprawdza wywołujący – ten moduł ich nie zna.

const KEEP_POS_MS = 120000; // po chwilowym braku sygnału trzymamy ostatnią pozycję najwyżej 2 min

/** Bieżący stan odczytu; pos: { lat, lon, acc, at } albo null, err: komunikat albo null, watch: numer odczytu albo null. */
export const GPS = { pos: null, err: null, watch: null };

/**
 * Włącza ciągły odczyt położenia (raz). Przy ukrytej stronie nic nie robi – odczyt wznawia render() po powrocie.
 * @param {() => void} onChange wołane po każdej nowej pozycji albo błędzie
 */
export function startGps(onChange) {
  if (GPS.watch != null || document.hidden) return;
  if (!('geolocation' in navigator)) { GPS.err = 'Ta przeglądarka nie udostępnia lokalizacji'; return; }
  GPS.watch = navigator.geolocation.watchPosition(
    (p) => { GPS.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() }; GPS.err = null; onChange(); },
    (e) => {
      GPS.err = e.code === 1 ? 'Brak zgody na lokalizację – zezwól w ustawieniach przeglądarki albo wybierz zapisane miejsce.' : 'Nie udało się ustalić lokalizacji.';
      // przy chwilowym timeoucie zostawiamy świeżą pozycję, w innych przypadkach – nie
      if (e.code !== 3 || Date.now() - (GPS.pos?.at || 0) > KEEP_POS_MS) GPS.pos = null;
      onChange();
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 25000 },
  );
}

/** Wyłącza odczyt. Starej pozycji nie ufamy – po powrocie użytkownik może być gdzie indziej. */
export function stopGps() {
  if (GPS.watch != null) { navigator.geolocation.clearWatch(GPS.watch); GPS.watch = null; }
  GPS.pos = null; GPS.err = null;
}

/**
 * Jednorazowy odczyt (przycisk „Moja lokalizacja” w oknie miejsca) – nie włącza ciągłego.
 * @returns {Promise<{lat: number, lon: number, acc: number}>}
 */
export function getPositionOnce() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Error('Brak lokalizacji w tej przeglądarce')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1 ? 'Brak zgody na lokalizację' : 'Nie udało się ustalić lokalizacji')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 },
    );
  });
}
