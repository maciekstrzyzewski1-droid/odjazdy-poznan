// Tekst z serwera (wyjątek WFS, nazwy z danych, przyczyny błędów) przed wypisaniem w logu CI.

const MAX_LENGTH = 200;

/**
 * Znaki sterujące → spacje, rozbite „::” i „##[” (polecenia logu GitHub Actions), najwyżej 200 znaków.
 * @param {unknown} value tekst z zewnątrz
 * @returns {string} tekst bezpieczny do jednego wiersza logu
 */
export const safeText = (value) => String(value)
  .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
  .replace(/:(?=:)/g, ': ')
  .replaceAll('##[', '## [')
  .slice(0, MAX_LENGTH);
