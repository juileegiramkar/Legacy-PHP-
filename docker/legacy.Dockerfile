FROM composer:2 AS vendor
WORKDIR /app
COPY legacy/composer.json legacy/composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --prefer-dist
COPY legacy .
RUN composer dump-autoload --no-dev --no-scripts --optimize

# Ubuntu 24.04 ships PHP 8.3 with the PostgreSQL extension prebuilt.
FROM ubuntu:24.04
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      apache2 libapache2-mod-php8.3 php8.3-cli php8.3-curl php8.3-mbstring php8.3-pgsql php8.3-xml \
 && rm -rf /var/lib/apt/lists/* \
 && a2enmod rewrite
COPY docker/legacy.apache.conf /etc/apache2/sites-available/000-default.conf
WORKDIR /var/www/html
COPY --from=vendor /app .
RUN chown -R www-data:www-data storage bootstrap/cache
EXPOSE 80
CMD ["apache2ctl", "-D", "FOREGROUND"]
