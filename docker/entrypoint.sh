#!/bin/sh
set -eu

mkdir -p "$(dirname "$DB_DATABASE")"
chown -R www-data:www-data "$(dirname "$DB_DATABASE")"
su -s /bin/sh www-data -c 'php /var/www/database/migrate.php'
su -s /bin/sh www-data -c 'php /var/www/database/seed_demo.php'

exec apache2-foreground
