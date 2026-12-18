# Sortube

Filters the YouTube home feed by duration. Videos outside your selected range are hidden, and the feed keeps loading until the first screen is filled with matches.

## Install in Chrome

1. Open `chrome://extensions`.
2. Turn on Developer mode.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.
4. Refresh a YouTube home tab that is already open.

By default, videos from 1 to 3 hours stay visible. In the Sortube popup you can adjust both bounds on a single non-linear dual-range slider (setting the left handle to `0` disables the minimum, and setting the right handle to `10 h+` disables the maximum) or pick one of the quick presets.

## Localization

Sortube automatically detects your system/browser language (`navigator.languages`, `navigator.language`, `chrome.i18n.getUILanguage()`) and displays the popup, toast notifications, and extension metadata in that language (falling back to English for unsupported locales).

Supported languages: English (`en`), Русский (`ru`), Español (`es`), Português (`pt_BR`), Français (`fr`), Deutsch (`de`), Italiano (`it`), Українська (`uk`), Polski (`pl`), Türkçe (`tr`), 日本語 (`ja`), 한국어 (`ko`), 简体中文 (`zh_CN`), 繁體中文 (`zh_TW`), हिन्दी (`hi`), Bahasa Indonesia (`id`).

## По-русски

Фильтр главной YouTube по длительности. Ролики вне выбранного диапазона скрываются, а лента автоматически долистывается, пока первый экран не заполнится подходящими видео.

### Установка в Chrome

1. Открой `chrome://extensions`.
2. Включи «Режим разработчика».
3. Нажми «Загрузить распакованное расширение» и выбери папку `C:\Dev\PERSONAL\sortube`.
4. Обнови уже открытую главную YouTube.

По умолчанию остаются ролики от 1 до 3 часов. В окне Sortube оба предела регулируются на едином нелинейном слайдере (левый бегунок на `0` снимает нижнюю границу, правый на `10 ч+` — верхнюю) либо кнопками быстрых пресетов. Интерфейс автоматически подстраивается под язык системы.
