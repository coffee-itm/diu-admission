# pg_dump + zstd + age + rclone with cron (§9 layer 3).
#
# No database server in this image: Supabase is the only database (§8.6), so the backup job is a pure client. It used
# to be `FROM postgres:17-alpine`, which shipped a full Postgres server (and many packages) that was never started —
# only its client tools were used. Baking in the matching client keeps the Trivy surface small and the version
# explicit. `postgresql17-client` matches the Supabase primary (Postgres 17); pg_dump and the server must not drift.
FROM alpine:3.21
RUN apk upgrade --no-cache && apk add --no-cache \
      postgresql17-client \
      zstd age rclone tini bash curl redis
COPY infra/backup/*.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh && echo '15 2 * * * /usr/local/bin/dump.sh >> /proc/1/fd/1 2>&1' > /etc/crontabs/root \
 && echo '5 * * * * [ -f /backups/.exam-window ] && /usr/local/bin/dump.sh >> /proc/1/fd/1 2>&1' >> /etc/crontabs/root \
 && echo '30 4 * * 0 /usr/local/bin/verify.sh >> /proc/1/fd/1 2>&1' >> /etc/crontabs/root
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["crond", "-f", "-l", "8"]
