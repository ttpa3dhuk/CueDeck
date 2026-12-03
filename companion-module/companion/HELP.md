## CueDeck

[CueDeck](https://github.com/ttpa3dhuk/CueDeck) is a free presentation playout for live events: speaker playlist, preview / program, timer and messages on the confidence monitor, video, blackout (macOS / Windows).

The module controls CueDeck from Stream Deck and shows its state on the buttons: the running timer that flashes when time is over, slide counter, what is in preview, the next speaker, video time left, tally on speaker buttons.

### Setup

1. **CueDeck:** ⚙ button at the bottom → **External control** → ☑ **Enable**. The status line should read `● Running — 127.0.0.1 · HTTP 9420 · OSC 9421`. (CueDeck 0.7.0 is Russian-only: «Внешнее управление» → «Включить»; the interface language is in ⚙ Settings → Interface from the next version.)
2. **Companion:** add the **CueDeck** connection. Same computer — leave `127.0.0.1` / `9420`.
3. Open **Presets → CueDeck** and drag the buttons you need onto a page.

**Companion on another computer:** in CueDeck also tick ☑ **From network**. Enter the IP of the CueDeck computer in the connection. If network access is protected, copy the access key from CueDeck to the connection's **CueDeck access key / Ключ доступа CueDeck** field.

### Presets

| Section         | Buttons                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Timer           | start/pause with live time (colour as on the monitor, flashes after zero), start, pause, restart, reset, ±1 / ±5 min, 5 / 10 / 15 / 20 min, presets 1–4 from CueDeck, “timer only” ⛶, mode |
| Program         | NEXT with slide counter (amber on the last slide), BACK, TAKE with preview name, BLACKOUT, “on air” display                                                                                |
| OMT             | tally lamp of the Program OMT output (CueDeck 0.10+, module 0.2.0+): red — on air in vMix, green — in preview; pressing does nothing |
| Video on air    | play/pause with time left, from start, stop, ±10 s, sound on/off, loop                                                                                                                     |
| Playlist        | next / previous speaker into preview, speaker 1–8 into preview or straight on air — red when on air, green when in preview                                                                 |
| Speaker message | presets 1–4 (text from CueDeck), clear                                                                                                                                                     |
| Preview         | slide ▶ / ◀, video play/pause and ±10 s, clear                                                                                                                                                                  |

The **Hall timer** presets control the clock on the audience screen. **Outputs and project** contains the audience window, test screen, Syphon/Spout, OMT and Save Project buttons. **NDI** has toggle, on and off buttons for the timer, audience and prompter outputs. Green means the output is running. Amber means it reported an error. The NDI audience tally button shows the receiver count and lights red for program or green for preview when a receiver sends tally. The corresponding variables include `ndi_program_receivers`, `ndi_program_tally` and `ndi_program_state`.

NDI and the Syphon/Spout prompter buttons require CueDeck with those routes in its **Command list…**. Run the NDI outputs from CueDeck's output settings once to check that the NDI runtime is available.

Preset button language — in the connection settings: Auto (as in CueDeck, default), English or Russian.

### Actions, feedbacks, variables

- **Actions** list the most common commands. For other commands use **Custom command** with a path from CueDeck → ⚙ Settings → External control → **Command list…**, e.g. `timer/set/20`.
- **Feedbacks:** no connection, timer colour, time is over (blink), timer running, “timer only”, blackout, OMT on air / in preview, video playing, muted, loop, message shown, last slide, preview loaded, entry N on air / in preview.
- **Variables:** `$(cuedeck:timer)`, `$(cuedeck:slide)`, `$(cuedeck:preview)`, `$(cuedeck:next)`, `$(cuedeck:video_remaining)`, `$(cuedeck:speaker_1)`…, `$(cuedeck:omt_on)`, `$(cuedeck:omt_program)`, `$(cuedeck:omt_preview)`, `$(cuedeck:omt_receivers)` — full list in **Variables → cuedeck**.

Program commands go **straight to the audience screen**, like the clicker.

---

## CueDeck (по-русски)

Модуль управляет CueDeck со Stream Deck и показывает его состояние на кнопках: живой таймер с миганием после нуля, счётчик слайдов, что в превью, следующий спикер, остаток ролика, красный/зелёный на кнопках спикеров (эфир / превью), статус выходов OMT.

**Подключение:** в CueDeck ⚙ Настройки → **Внешнее управление** → ☑ **Включить**. В Companion добавить подключение **CueDeck** (на этом же компьютере ничего не менять). Дальше **Presets → CueDeck** — перетащить нужные кнопки на страницу. Язык подписей на кнопках пресетов — в настройках подключения.

**Companion на другом компьютере:** в CueDeck включите «Из сети», в подключении укажите IP компьютера с CueDeck. Если включена защита управления из сети, перенесите ключ из CueDeck в поле **CueDeck access key / Ключ доступа CueDeck**.

**NDI и Syphon/Spout.** В разделе пресетов **NDI** есть включение, выключение и переключение каждого выхода. Зелёный фон показывает работающий выход, янтарный означает ошибку. Лампа NDI «Зал» показывает число получателей и меняет цвет, когда получатель отправляет tally. В пресетах «Выходы и проект» есть кнопки Syphon/Spout для зала и суфлёра. Для NDI и GPU-выхода суфлёра проверьте наличие команд в «Настройки → Внешнее управление → Список команд…» в вашей сборке CueDeck.

Команда, которой нет в списке действий, — действие **Custom command** и путь из CueDeck → ⚙ Настройки → Внешнее управление → **Список команд…** (например `timer/set/20`).

Команды эфира идут **сразу в зал**, как с кликера.

## Independent hall timer

Prompter timer actions keep their existing IDs and continue to control the confidence monitor. Hall timer actions and the Hall timer preset section control the separate audience clock: start/pause/reset, duration, mode, visibility, loop, tick and gong. Starting also shows the timer. Tick and gong use program audio.

Hall timer feedback and `audience_timer*` variables are separate from `timer*`. Older CueDeck versions without a hall timer leave the new variables empty or false; update CueDeck before using these actions. Existing custom commands `timer/loop`, `timer/tick` and `timer/gong` now target the hall controls.
