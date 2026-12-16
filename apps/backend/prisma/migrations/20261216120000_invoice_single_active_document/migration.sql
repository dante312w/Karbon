-- Un solo documento vigente (no anulado) por pedido y tipo de documento (KRB-02, ADR 0019).
--
-- Antes de la corrección de KRB-02, dos emisiones simultáneas podían dejar dos documentos para el
-- mismo pedido. Se conserva el primero que se emitió y los demás se anulan, con constancia en la
-- auditoría. En una instalación sin duplicados esta parte no cambia nada.
WITH ranked AS (
  SELECT
    "id",
    "prefix",
    "number",
    row_number() OVER w AS "position",
    first_value("prefix" || "number") OVER w AS "kept"
  FROM "invoices"
  WHERE "status" <> 'VOIDED'
  WINDOW w AS (PARTITION BY "order_id", "document_type" ORDER BY "issued_at", "number", "id")
),
voided AS (
  UPDATE "invoices" AS i
  SET "status" = 'VOIDED', "voided_at" = now(), "updated_at" = now()
  FROM ranked AS r
  WHERE i."id" = r."id" AND r."position" > 1
  RETURNING i."id", r."prefix", r."number", r."kept"
)
INSERT INTO "audit_logs" ("id", "user_id", "action", "entity", "entity_id", "metadata", "created_at")
SELECT
  uuidv7(),
  NULL,
  'invoice.void',
  'invoice',
  v."id"::text,
  jsonb_build_object(
    'number', v."prefix" || v."number",
    'reason', 'Documento duplicado del mismo pedido; queda vigente ' || v."kept",
    'automatic', true
  ),
  now()
FROM voided AS v;

-- Aunque falle la lógica de la aplicación, la base no acepta un segundo documento vigente.
CREATE UNIQUE INDEX "invoices_order_document_active_key" ON "invoices" ("order_id", "document_type") WHERE "status" <> 'VOIDED';
