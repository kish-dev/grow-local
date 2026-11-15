# GROW Local

Личный планировщик для Windows и macOS: задачи на день, планы на неделю и месяц, привычки, итоги и таймлайн. При первом запуске списки пустые.

## Запуск из исходников

Установи Node.js 24.x и pnpm 11.25.0. Из папки репозитория выполни в PowerShell или Терминале:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Откроется окно GROW Local. Git и сетевой доступ для работы приложения не нужны.

## Установщики

- **Windows x64:** на Windows выполни `pnpm build:win`. Установщик `.exe` появится в `dist`.
- **macOS:** на Mac выполни `pnpm build:mac`. В `dist` появятся отдельные `.dmg` для Apple Silicon (arm64) и Intel (x64). Перетащи GROW Local в «Программы». Локальные сборки не проходят нотариализацию Apple.

## Данные и проверки

- macOS: `~/Library/Application Support/GROW Local/data/grow`.
- Windows: `%APPDATA%\GROW Local\data\grow`.
- Для резервной копии закрой приложение и скопируй папку `data/grow`. Автоматической синхронизации между компьютерами нет.
- `pnpm server` открывает ту же панель в браузере по адресу `http://127.0.0.1:3030`, с отдельным хранилищем в `.local`.
- `pnpm exec playwright install chromium`, затем `pnpm test` проверяет хранилище и интерфейс на временных данных.
