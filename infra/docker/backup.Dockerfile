# pg_dump + zstd + age + rclone with cron (§9 layer 3).
FROM postgres:17-alpine
RUN apk upgrade --no-cache && apk add --no-cache zstd age rclone tini bash curl redis
COPY infra/backup/*.sh /usr/local/bin/
# gosu ships with the postgres image for its server entrypoint, which this client-only image never uses;
# its old Go stdlib fails the Trivy gate.
RUN rm -f /usr/local/bin/gosu \
 && chmod +x /usr/local/bin/*.sh && echo '15 2 * * * /usr/local/bin/dump.sh >> /proc/1/fd/1 2>&1' > /etc/crontabs/root \
 && echo '5 * * * * [ -f /backups/.exam-window ] && /usr/local/bin/dump.sh >> /proc/1/fd/1 2>&1' >> /etc/crontabs/root \
 && echo '30 4 * * 0 /usr/local/bin/verify.sh >> /proc/1/fd/1 2>&1' >> /etc/crontabs/root
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["crond", "-f", "-l", "8"]
