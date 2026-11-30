FROM oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d AS web
WORKDIR /src
COPY web/src web/src
COPY web/models web/models
COPY backend/internal/nasctl/models.json backend/internal/nasctl/models.json
COPY web/plugin web/plugin
COPY web/assets web/assets
COPY truenas/cockpit*.ts truenas/login.ts truenas/port-feedback.ts truenas/build-cockpit.ts truenas/
COPY truenas/public truenas/public
COPY truenas/native-runtime-text.ts truenas/native-script-text.ts truenas/native-text.ts truenas/native-help.ts truenas/script-editor.ts truenas/preset-telemetry.ts truenas/fan-policy.ts truenas/fan-presets.ts truenas/fan-flow.ts truenas/calibration.ts truenas/sensor-picker.ts truenas/draft.ts truenas/led-preview.ts truenas/shell.ts truenas/led-form.ts truenas/fan-form.ts truenas/curve-editor.ts truenas/admin.ts truenas/monitor.ts truenas/monitor-details.ts truenas/diagnostics.ts truenas/preferences.ts truenas/curves.ts truenas/source-health.ts truenas/
RUN mkdir -p /out && bun build web/src/features/nas/i18n/index.ts --target browser --format iife --outfile /out/i18n.js && \
    bun build truenas/monitor.ts --target browser --format iife --outfile /out/monitor.js && \
    bun build truenas/admin.ts --target browser --format iife --outfile /out/admin.js && \
    bun truenas/build-cockpit.ts /out

FROM php:8.4-apache@sha256:3550aedd1c7bdfe26283c7b1550ef76509e6c2b1284aef814e6f2e325b7c9688
RUN a2enmod ssl headers rewrite && a2dissite 000-default && \
    echo 'Listen 8443 https' > /etc/apache2/ports.conf
COPY --chmod=0644 truenas/apache.conf /etc/apache2/sites-enabled/monitor.conf
COPY truenas/public/ /var/www/html/
RUN rm /var/www/html/login-panel.inc /var/www/html/port-feedback.inc
COPY truenas/monitor.php truenas/inventory.php truenas/login-session.php /var/www/
COPY --from=web /out/ /var/www/html/
RUN mkdir /var/www/managed-pages && for page in index cockpit admin monitor native; do cp "/var/www/html/$page.html" /var/www/managed-pages/; done
COPY web/plugin/css/app.css web/plugin/css/fan-history.css web/assets/icon.svg /var/www/html/
COPY LICENSE /var/www/html/license.txt
COPY docs/third-party.md /var/www/html/credits.txt
COPY LICENSE README.md docs/third-party.md /usr/share/doc/ugreen-nas-control/
RUN chmod -R a+rX /var/www/html /var/www/monitor.php /var/www/inventory.php /var/www/login-session.php /var/www/managed-pages /usr/share/doc/ugreen-nas-control
USER www-data
ENV APACHE_RUN_USER=www-data APACHE_RUN_GROUP=www-data APACHE_RUN_DIR=/tmp APACHE_LOCK_DIR=/tmp APACHE_PID_FILE=/tmp/apache2.pid APACHE_LOG_DIR=/logs
EXPOSE 8443
CMD ["apache2", "-DFOREGROUND"]
