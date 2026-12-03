# Сборка страниц Companion

Оба файла, RU и EN, собираются скриптом из той же таблицы переменных, что использует CueDeck:

```bash
npm run companion:build
```

CueDeck встраивает оба файла при `npm run build`. В «Настройки → Внешнее управление → Экспорт страницы…» предлагается файл на текущем языке приложения.

| № | Русский файл | English file |
| --- | --- | --- |
| 1 | CueDeck | CueDeck |
| 2 | CueDeck: ещё кнопки 1 | CueDeck: more buttons 1 |
| 3 | CueDeck: ещё кнопки 2 | CueDeck: more buttons 2 |
| 4 | CueDeck: Remote 1 | CueDeck: Remote 1 |
| 5 | CueDeck: Remote 2 | CueDeck: Remote 2 |
| 6 | CueDeck: таймер зала | CueDeck: hall timer |
| 7 | CueDeck: NDI и GPU | CueDeck: NDI and GPU |

Раскладка и подписи — `companion/build.ts`; переменные — `src/main/remote/companion-vars.ts`; отправка из CueDeck — `src/main/remote/companion-push.ts`. Формат — экспорт Companion 5.0.6 (JSON, version 12). В Companion 5 кегль текста — **% от высоты элемента**: подписи 25–36, иначе «Shrink to fit» режет слова пополам.
