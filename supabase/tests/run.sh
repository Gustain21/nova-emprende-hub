#!/usr/bin/env bash
# Prueba las migraciones de drizzle/ en un Postgres temporal local. No toca ninguna base real.
set -euo pipefail
# PGBIN: carpeta bin de un PostgreSQL completo (p. ej. nix build nixpkgs#postgresql_17).
export PATH="${PGBIN:+$PGBIN:}$PATH"
cd "$(dirname "$0")/../.."
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE
D=$(mktemp -d); AS=(); [ "$(id -u)" = 0 ] && { chown 65534:65534 "$D"; AS=(setpriv --reuid 65534 --regid 65534 --clear-groups); }
export HOME=$D
trap '"${AS[@]}" pg_ctl -D "$D/db" -m immediate stop >/dev/null 2>&1; rm -rf "$D"' EXIT
"${AS[@]}" initdb -D "$D/db" -U postgres -A trust >/dev/null
"${AS[@]}" pg_ctl -D "$D/db" -o "-c listen_addresses='' -k $D" -w start >/dev/null
P=(psql -X -h "$D" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
"${P[@]}" -f supabase/tests/base.sql
for f in drizzle/migrations/*.sql; do sed -E '/^create extension/Id' "$f" | "${P[@]}" -f - >/dev/null 2>"$D/err" || { echo "$f"; cat "$D/err"; exit 1; }; done
"${P[@]}" -t -f supabase/tests/purchase_owner_and_sale_notice.sql 2>&1 | grep -E 'ok  |FALLO|ERROR' | sed 's/.*NOTICE:  //'
[ "${PIPESTATUS[0]}" = 0 ]
# Concurrencia: 12 entregas simultáneas del mismo evento => una compra, un correo y un aviso.
pids=()
for i in $(seq 12); do "${P[@]}" -tc "select enqueue_sale_notification('t_conc', r.purchase_id, now(), '{}') from record_paddle_payment('t_conc','00000000-0000-0000-0000-0000000000b1',null,'compra@x.test',55.99,'EUR') r" >/dev/null & pids+=($!); done
for p in "${pids[@]}"; do wait "$p"; done
R=$("${P[@]}" -Atc "select (select count(*) from purchases where provider_payment_id='t_conc') || '/' || (select count(*) from email_outbox where idempotency_key='sale-notify-t_conc') || '/' || (select count(*) from email_outbox where template_data->>'purchase_id' = (select id::text from purchases where provider_payment_id='t_conc') and kind='purchase_access')")
[ "$R" = "1/1/1" ] && echo "ok  concurrencia: 12 entregas, 1 compra, 1 aviso, 1 correo" || { echo "FALLO concurrencia $R"; exit 1; }
