// Zapis pliku w całości albo wcale: przerwany przebieg nie zostawia uciętego JSON-a.
import fs from 'node:fs';

/**
 * Zapisuje do pliku .tmp obok celu i podmienia go przez rename; po błędzie sprząta .tmp.
 * @param {string} file ścieżka docelowa
 * @param {string} data treść
 * @throws {Error} zapis albo podmiana się nie udały (poprzednia zawartość zostaje)
 */
export function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}
