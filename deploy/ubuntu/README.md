# NightSprint на Ubuntu 24.04 LTS

Схема подключения игроков — Electron → HTTPS → Nginx → Node.js на 127.0.0.1:39710 → SQLite в /var/lib/nightsprint. В сборке сервера нет игровых ресурсов, учётных записей или ключей.

1. На настроенном Ubuntu 24.04 используйте действующий HTTPS-виртуальный хост Nginx. Внутренний порт 39710 слушает только loopback.
2. Установите Node.js 24.23.0 под архитектуру сервера в /opt/nightsprint-node. Сверьте архив с подписанным SHASUMS256.txt. Проверьте `/opt/nightsprint-node/bin/node --version` и `/opt/nightsprint-node/bin/node -e "require('node:sqlite')"`. [Официальный выпуск](https://nodejs.org/dist/v24.23.0/)
3. При первом размещении создайте служебного пользователя, если он ещё отсутствует. Распакуйте серверный архив. Перед обновлением сохраните копию базы.

~~~sh
sudo useradd --system --user-group --home-dir /var/lib/nightsprint --shell /usr/sbin/nologin nightsprint
sudo install -d -m 755 /opt/nightsprint
sudo tar -xzf NightSprint-server.tar.gz -C /opt/nightsprint
sudo install -m 644 /opt/nightsprint/deploy/nightsprint*.service /opt/nightsprint/deploy/nightsprint*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nightsprint.service nightsprint-backup.timer
curl --fail http://127.0.0.1:39710/api/health
~~~

4. Включите содержимое `nginx-location.conf.example` внутри существующего HTTPS-блока `server`. Сохраните действующие сертификаты. После `sudo nginx -t` выполните `sudo systemctl reload nginx`. Проверьте `curl --fail https://ВАШ-ДОМЕН/api/health`. [Документация Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)
5. Для клиента задайте переменную сборки NIGHTSPRINT_RELEASE_ORIGIN равной полному HTTPS origin без завершающего слеша при запуске npm run package:win и npm run package:mac. Логика игры одинакова для всех адресов. Пустое значение собирает локальный кандидат. Для испытаний main-процесс принимает NIGHTSPRINT_API_URL. Секреты в клиенте не требуются.
6. Проверьте вход двух игроков и общий рейтинг одной сложности. Затем перезапустите службу и проверьте те же результаты. Публичный тег и GitHub Pre-release создаются после этой проверки и проверки установщика.

## Обслуживание данных

Таймер сохраняет до 14 ежедневных согласованных копий SQLite. Контроль — `systemctl list-timers nightsprint-backup.timer`. Для защиты от потери VPS сохраняйте копию вне этого компьютера в закрытом хранилище. Учётные данные хранилища задаются только на VPS. Первая копия вручную — `sudo systemctl start nightsprint-backup.service`.

Восстановление — остановить службу, затем от пользователя nightsprint выполнить:

~~~sh
python3 /opt/nightsprint/deploy/database.py restore /var/lib/nightsprint/sprint.sqlite /var/lib/nightsprint/backups /путь/к/снимку.sqlite
~~~

После успешной проверки целостности запустить службу и проверить /api/health, вход и таблицу результатов. Утилита сохраняет копию базы до восстановления.

Для переноса проверенного администратором файла локальной базы используйте тот же вызов с import вместо restore. Утилита снимает согласованные копии обеих баз, сохраняет хеши и соли scrypt, пропускает конфликты логина и повторные идентификаторы результатов. Старые попытки хранятся отдельно от подтверждённого рейтинга. Клиентского API импорта нет. Не принимайте файл SQLite неизвестного происхождения как источник доверенных аккаунтов.
