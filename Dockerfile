FROM node:22-alpine AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY static ./static
COPY public/api ./public/api
COPY public/.htaccess ./public/.htaccess
COPY public/.user.ini ./public/.user.ini
COPY public/favicon.svg public/site.webmanifest public/android-chrome-192x192.png public/android-chrome-512x512.png ./public/
RUN npm run build

FROM php:8.3-apache-bookworm
RUN apt-get update \
    && apt-get install --yes --no-install-recommends libsqlite3-0 libsqlite3-dev libcurl4-openssl-dev libonig-dev \
    && docker-php-ext-install curl mbstring pdo_sqlite \
    && a2enmod rewrite headers \
    && printf 'upload_max_filesize=10M\npost_max_size=12M\n' > /usr/local/etc/php/conf.d/uploads.ini \
    && sed -i 's/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf \
    && apt-get purge --yes --auto-remove libsqlite3-dev libonig-dev \
    && rm -rf /var/lib/apt/lists/*
COPY --from=frontend /app/public/ /var/www/html/
COPY database/ /var/www/database/
COPY docker/entrypoint.sh /usr/local/bin/fewodashboard-entrypoint
RUN chmod +x /usr/local/bin/fewodashboard-entrypoint \
    && mkdir -p /var/lib/fewodashboard \
    && mkdir -p /var/www/storage \
    && chown -R www-data:www-data /var/lib/fewodashboard /var/www/storage \
    && chmod 700 /var/www/storage
ENV APP_ENV=local \
    DB_DRIVER=sqlite \
    DB_DATABASE=/var/lib/fewodashboard/database.sqlite \
    FEWODASHBOARD_API_BOOTSTRAP=/var/www/html/api/bootstrap.php
EXPOSE 80
ENTRYPOINT ["fewodashboard-entrypoint"]
