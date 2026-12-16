# syntax=public.ecr.aws/docker/library/dockerfile:1.7
FROM public.ecr.aws/docker/library/node:22-alpine AS frontend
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

FROM public.ecr.aws/docker/library/php:8.3-apache-bookworm
COPY --from=public.ecr.aws/docker/library/composer:2 /usr/bin/composer /usr/bin/composer
COPY public/api/composer.json public/api/composer.lock /var/www/html/api/
RUN --mount=type=secret,id=composer_auth \
    apt-get update \
    && apt-get install --yes --no-install-recommends libsqlite3-0 libsqlite3-dev libcurl4-openssl-dev libonig-dev libonig5 unzip \
    && docker-php-ext-install curl mbstring pdo_sqlite \
    && a2enmod rewrite headers \
    && printf 'upload_max_filesize=10M\npost_max_size=12M\n' > /usr/local/etc/php/conf.d/uploads.ini \
    && sed -i 's/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf \
    && COMPOSER_AUTH="$(cat /run/secrets/composer_auth)" COMPOSER_ALLOW_SUPERUSER=1 composer install \
        --working-dir=/var/www/html/api \
        --no-dev --prefer-dist --no-interaction --no-progress --optimize-autoloader \
    && rm -rf /root/.cache/composer /usr/bin/composer \
    && apt-get purge --yes --auto-remove libsqlite3-dev libonig-dev unzip \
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
