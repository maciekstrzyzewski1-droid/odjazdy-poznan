# Task 7 report
Implemented app/search.js (constants, frecency, trimHistory, recordUse, forget, topHistory, suggest), tests/search.test.mjs (5 tests: 3 from plan + place-rename/dedupe/empty-q + limit/dedupe), sw.js: search.js in SHELL_FILES, SHELL v6.
Extra export: trimHistory(history, nowMs) for reuse in Task 8 normalizeState.
Rules: history/places matched by every query word being a prefix of a word of normalize(label); place history items resolved to current name/lat/lon BEFORE matching (stale label does not match), missing pins skipped. Order: history (<=5, frecency) -> places -> stops (stopsFor(q, remaining)) -> addresses (searchAddr(addr, words, remaining)); dedupe k+id; total <= limit.
TDD: the one failing run observed was the 4th test (stale label matched against old name), fixed by resolving first. Initial RED for the missing module was not captured separately (tests and module written together).
Tests: node --test "tests/*.test.mjs" -> 73 pass, 0 fail. app.js untouched (1075 lines).

## Fix round 1
1. suggest(): stopsFor(q, limit) and searchAddr(addr, words, limit) now ask each source for the full limit; `add` dedupes and caps. Test 'przystanek z historii nie dubluje się w przystankach; limit' now puts 'Rondo 1' (which is really returned by stopsFor) into history and asserts length === 6 and a single occurrence. Verified RED against the old search.js (fails), GREEN after fix.
2. forget(): added JSDoc (@param history/k/id, @returns HistoryItem[]).
Tests: node --test tests/search.test.mjs -> 5 pass; node --test "tests/*.test.mjs" -> all pass (see output in return). No app rendering change (pure logic, not yet wired to UI), so no browser re-check; app.js untouched.
