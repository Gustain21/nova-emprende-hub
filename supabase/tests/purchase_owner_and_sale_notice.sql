-- Datos ficticios. Cada bloque es una regla; cualquier fallo aborta.
\set ON_ERROR_STOP on
update email_delivery_config set activated_at = now() - interval '1 day', sale_notifications_since = now() - interval '1 hour';
insert into products (id, name, slug, product_type) values
  ('00000000-0000-0000-0000-0000000000e1','Ebook','ebook','ebook'), ('00000000-0000-0000-0000-0000000000a1','App','app','app'),
  ('00000000-0000-0000-0000-0000000000b1','Pack','pack','bundle');
insert into bundle_items values ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000a1');
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000001','Sesion@x.test', now()), ('00000000-0000-0000-0000-000000000002','Compra@x.test', now()),
  ('00000000-0000-0000-0000-000000000003','sinverificar@x.test', null);

create function pg_temp.pay(tx text, prod text, sess int, mail text) returns text language sql as $$
  select purchase_status || ':' || granted || ':' || coalesce(right(purchase_user_id::text,1),'-') from record_paddle_payment(
    tx, (select id from products where slug=prod), ('00000000-0000-0000-0000-00000000000'||sess)::uuid, mail, 19.99, 'EUR') $$;
create function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
  begin if got is distinct from want then raise exception 'FALLO %: % <> %', what, got, want; end if; raise notice 'ok  %', what; end $$;
create function pg_temp.acc(u int) returns bigint language sql as $$
  select count(*) from entitlements where active and user_id = ('00000000-0000-0000-0000-00000000000'||u)::uuid $$;
create function pg_temp.claim(u int) returns text language plpgsql as $$ declare r record; begin
  perform set_config('test.uid', '00000000-0000-0000-0000-00000000000'||u, false);
  select * into r from claim_purchases_by_email(); return r.claimed_count || '/' || r.entitlements_granted; end $$;

select pg_temp.eq(pg_temp.pay('t_diff','ebook',1,' COMPRA@x.test '), 'paid:true:2', 'sesión distinta: titular = email del formulario');
select pg_temp.eq(pg_temp.acc(1), 0::bigint, 'sesión distinta: la cuenta ajena no recibe acceso');
select pg_temp.eq((select recipient from email_outbox where idempotency_key='purchase-access-'||(select id from purchases where provider_payment_id='t_diff')), 'compra@x.test', 'email de entrega = email del formulario');
select pg_temp.eq(pg_temp.pay('t_diff','ebook',1,'compra@x.test'), 'paid:true:2', 'paid/completed repetido: mismo titular');
select pg_temp.eq((select count(*) from purchases), 1::bigint, 'duplicado: una compra');
select pg_temp.eq((select count(*) from email_outbox), 1::bigint, 'duplicado: un correo al comprador');
select pg_temp.eq(pg_temp.pay('t_same','ebook',1,'sesion@x.test'), 'paid:true:1', 'sesión igual');

select pg_temp.eq(pg_temp.pay('t_guest','pack',1,'nueva@x.test'), 'paid:false:-', 'invitada nueva con sesión ajena: queda pendiente');
select pg_temp.eq(sale_access_status((select id from purchases where provider_payment_id='t_guest')), 'pending_claim', 'acceso real: pendiente');
select pg_temp.claim(1);
select pg_temp.eq((select user_id from purchases where provider_payment_id='t_guest'), null::uuid, 'otra cuenta no puede reclamarla');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000004','Nueva@x.test');
select pg_temp.eq(pg_temp.claim(4), '0/0', 'sin verificar el correo no reclama');
update auth.users set email_confirmed_at = now() where email='Nueva@x.test';
select pg_temp.eq(pg_temp.claim(4), '1/1', 'verificada: reclama');
select pg_temp.eq(pg_temp.acc(4), 3::bigint, 'pack: pack y dos productos');
select pg_temp.eq(sale_access_status((select id from purchases where provider_payment_id='t_guest')), 'active', 'acceso real: activo');
update entitlements set active=false where product_id='00000000-0000-0000-0000-0000000000a1' and user_id::text like '%4';
select pg_temp.eq(sale_access_status((select id from purchases where provider_payment_id='t_guest')), 'incomplete', 'acceso real: pack incompleto');
select pg_temp.eq(pg_temp.pay('t_unv','ebook',1,'sinverificar@x.test'), 'paid:false:-', 'cuenta sin verificar: no recibe acceso directo');

-- Compra anterior asignada a otra cuenta: no cambia.
insert into purchases (user_id, product_id, status, provider, provider_payment_id, email, purchased_at) values
  ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1','paid','paddle','t_old','compra@x.test', now() - interval '2 hours');
select pg_temp.eq(pg_temp.pay('t_old','ebook',2,'compra@x.test'), 'paid:true:1', 'compra previa: titular intacto');
select pg_temp.eq(enqueue_sale_notification('t_old',(select id from purchases where provider_payment_id='t_old'),now(),'{}'), 'not_eligible', 'aviso de venta: nada retroactivo');

-- Pendiente creada por otra sesión: al pagarse manda el email del formulario. Cancelación no concede ni avisa.
insert into purchases (id, user_id, product_id, email) values ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000a1','sesion@x.test');
select pg_temp.eq(mark_paddle_payment_failed('t_pend','00000000-0000-0000-0000-0000000000f1'), 1, 'cancelación: marca fallida');
select pg_temp.eq(enqueue_sale_notification('t_pend','00000000-0000-0000-0000-0000000000f1',now(),'{}'), 'not_eligible', 'cancelación: sin aviso');
select pg_temp.eq((select right(purchase_user_id::text,1) from record_paddle_payment('t_pend','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-000000000001','compra@x.test',1,'EUR','00000000-0000-0000-0000-0000000000f1')), '2', 'pendiente de otra sesión: titular = email del formulario');
select pg_temp.eq(mark_paddle_payment_failed('t_pend'), 0, 'cancelación tardía no revierte un pago');

-- Aviso: una vez, aislado del correo del comprador.
select pg_temp.eq(enqueue_sale_notification('t_diff',(select id from purchases where provider_payment_id='t_diff'),now(),'{}'), 'queued', 'aviso de venta: encolado');
select pg_temp.eq(enqueue_sale_notification('t_diff',(select id from purchases where provider_payment_id='t_diff'),now(),'{}'), 'duplicate', 'aviso de venta: reintento no duplica');
select pg_temp.eq(enqueue_sale_notification('t_diff',(select id from purchases where provider_payment_id='t_same'),now(),'{}'), 'not_eligible', 'aviso de venta: la transacción debe ser la de la compra');
create temp table c as select * from claim_email_outbox(50);
select pg_temp.eq(finish_email_outbox(id, claim_token, 'retry', 'resend 503'), 'retry', 'fallo de correo: aviso a reintento') from c where kind='sale_notification';
select pg_temp.eq(count(*), 0::bigint, 'reintento: no se reenvía antes de tiempo') from claim_email_outbox(50);
update email_outbox set next_attempt_at = now() where kind='sale_notification';
select pg_temp.eq(count(*), 1::bigint, 'reintento: vuelve a reservarse solo el aviso') from claim_email_outbox(50) where kind='sale_notification' and attempts=2;
select pg_temp.eq(count(*), 0::bigint, 'correos del comprador no afectados por el fallo del aviso') from email_outbox where kind='purchase_access' and status<>'sending';

-- Reembolso total retira el acceso del titular correcto y un evento tardío no lo devuelve.
select pg_temp.eq((select result from apply_paddle_refund('adj1','t_same','full',19.99,'EUR')), 'refunded', 'reembolso total') ;
select pg_temp.eq(pg_temp.pay('t_same','ebook',1,'sesion@x.test'), 'refunded:false:1', 'evento tardío no reabre un reembolso');
select pg_temp.eq(sale_access_status((select id from purchases where provider_payment_id='t_same')), 'refunded', 'acceso real: retirado');

select pg_temp.eq(has_function_privilege(r, f, 'execute'), false, r||' no ejecuta '||split_part(f,'(',1))
from unnest(array['anon','authenticated']) r, unnest(array['enqueue_sale_notification(text,uuid,timestamptz,jsonb)','sale_access_status(uuid)','record_paddle_payment(text,uuid,uuid,text,numeric,text,uuid,jsonb,text)']) f;

-- Permiso de invitación: uno por transacción, invisible para el navegador.
insert into purchase_promo_consents (transaction_id, email, consent_text) values ('t_diff','compra@x.test','x');
insert into purchase_promo_consents (transaction_id, email, consent_text) values ('t_diff','otra@x.test','x') on conflict do nothing;
select pg_temp.eq((select string_agg(email, ',') from purchase_promo_consents where transaction_id='t_diff'), 'compra@x.test', 'invitación: un permiso por transacción');
select pg_temp.eq(has_table_privilege(r, 'purchase_promo_consents', p), false, r||' sin '||p||' en permisos de invitación')
from unnest(array['anon','authenticated']) r, unnest(array['select','insert','update','delete']) p;
