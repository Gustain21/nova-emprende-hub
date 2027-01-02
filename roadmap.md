# Roadmap

- [x] Corregir moneda AUTO (Argentina → USD).
- [x] Promoción ebook: fecha única 31/01/2027 Europe/Madrid; fuente (EBOOK_OFFER_END) y BD (sale_ends_at) alineadas, sin "30%".
- [x] Contacto: recepción real persistida + validación servidor + antispam; FAQ enlazado.
- [x] paddle-webhook: idempotencia, errores → 500, source_purchase_id, reembolsos parcial/total con recálculo.
- [x] Revisión 025cd77: registro+concesión atómicos, claim con bloqueo, validación ajustes, dead-letter, product_id persistido, atribución, sin emails en logs, IP fiable contacto.
- [x] Correos de compra/contacto vía Resend en producción: activos desde 10/10/2026; cola con 0 pendientes en la última lectura (09/11/2026).
- [x] Analytics frontend (corrección selectiva de compra) publicado en producción.
- [x] QA: alta normal confirmada; registro temporal cerrado el 09/11/2026. Compra automática, correo, acceso y descarga en QA confirmados por el usuario.
- [x] Auth producción Site URL = https://editorialnovaemprende.com (guardado manualmente por el propietario; verificado 09/11/2026 22:10 Madrid; antes https://bigbang-business-suite.lovable.app). Lista de redirecciones sin cambios (9 entradas); registro abierto, confirmación por email obligatoria, email activo, servidor OAuth desactivado.
- [ ] Compra real en PRODUCCIÓN (pago + reembolso total): no ejecutada; requiere autorización específica.
- [ ] Remitente de Auth: sigue el genérico por defecto. Plantillas ES preparadas en QA, no activas. Dominio de correo Lovable en estado Failed; NS de `notify` sin tocar porque Resend lo usa actualmente — no redelegar sin plan y autorización aparte.
- Nota: las versiones desplegadas de las funciones no son verificables con las lecturas disponibles (fechas de fuente ≠ despliegue); ETag ≠ SHA-256 y metadatos/bytes no prueban contenido actual.

- [x] Correos de acceso en español desde notify.authmail.editorialnovaemprende.com (dominio activo, hook desplegado 12/11/2026)

## Ajuste ebook solicitado 01/01/2027
- [x] Retorno postpago con successUrl limpia en formulario y _ptxn: 181 pruebas de regresión + 14 específicas reejecutadas, navegador 390/1280 px en Preview y build local, GET del catálogo con la configuración pública incorporada (200, 10 activos); sin publicación ni transacciones reales.
- [x] Compra directa bajo las portadas de Inicio, Ebook y ficha, sin duplicar CTA en la ficha.
- [x] Instrucciones postpago y correo de acceso según las pantallas reales.
- [x] 170 pruebas web y 33 de servidor; visual 390/1280 px y destinos sin pagar. Solo process-email-outbox desplegada; frontend sin publicar. Comparación con 093c0f5 revisada.

## Correo único de compra 02/01/2027
- [x] Correo de acceso renovado e invitación solo con permiso; funciones de correo y pago desplegadas.
- [ ] Publicar la web (casilla opcional, salto al catálogo): espera la aprobación de Gustavo.
