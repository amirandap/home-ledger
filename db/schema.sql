-- =============================================================================
-- Home Ledger: the whole schema. Every table and view starts with `tr_`.
--
-- Idempotent, structure only. CREATE TABLE IF NOT EXISTS does not add columns to
-- a table that exists: later changes need their own ALTER statements.
-- Constraint names are unique per database, so they carry the prefix too.
--
-- DATE CONVENTIONS (all are VARCHAR, nothing is enforced by the DB):
--   DMY  = 'DD/MM/YYYY'   MDY = 'MM/DD/YYYY'   ISO = 'YYYY-MM-DD'   YM = 'YYYY-MM'
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Reference data
-- ─────────────────────────────────────────────────────────────────────────────

-- Bank account entity. One account has N card terminals (banco_cuenta).
CREATE TABLE IF NOT EXISTS tr_cuentas (
  id                  INT          NOT NULL AUTO_INCREMENT,
  nombre              TEXT         NOT NULL,
  numero_cuenta       VARCHAR(50)  NULL DEFAULT NULL,             -- 2026-08-05
  banco_nombre        VARCHAR(100) NULL DEFAULT NULL,             -- 2026-08-05
  moneda              VARCHAR(3)   NULL DEFAULT NULL,             -- 2026-08-05
  activa              TINYINT(1)   NOT NULL DEFAULT 1,            -- 2026-08-05
  parent_id           INT          NULL DEFAULT NULL,
  color               VARCHAR(20)  DEFAULT '#6366f1',
  tipo                VARCHAR(20)  NOT NULL DEFAULT 'banco',      -- 'banco' | 'tarjeta'
  saldo_inicial       DOUBLE       NOT NULL DEFAULT 0,            
  saldo_inicial_fecha VARCHAR(20)  NULL DEFAULT NULL,             -- ISO
  PRIMARY KEY (id),
  UNIQUE KEY uniq_cuentas_numero (numero_cuenta),
  KEY idx_cuentas_parent (parent_id),
  CONSTRAINT tr_cuentas_fk_parent FOREIGN KEY (parent_id) REFERENCES tr_cuentas (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- NOTE: parent_id NULL is never equal to NULL in a UNIQUE key, so this key does
-- NOT prevent two root categories with the same nombre (SQLite used COALESCE).
CREATE TABLE IF NOT EXISTS tr_categorias (
  id          INT          NOT NULL AUTO_INCREMENT,
  nombre      VARCHAR(255) NOT NULL,
  descripcion TEXT,
  color       VARCHAR(20)  DEFAULT '#6366f1',
  icono       VARCHAR(100),
  parent_id   INT          NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY idx_cat_nombre_parent (nombre(191), parent_id),
  KEY idx_cat_parent (parent_id),
  CONSTRAINT tr_categorias_fk_parent FOREIGN KEY (parent_id) REFERENCES tr_categorias (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_tasas_cambio (
  mes     VARCHAR(7)  NOT NULL,                                   -- YM
  usd_dop DOUBLE      NOT NULL,
  fuente  VARCHAR(20) DEFAULT 'api',                              -- 'api' | 'manual'
  PRIMARY KEY (mes)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Card terminal ('AMEX-1234') -> account.
CREATE TABLE IF NOT EXISTS tr_banco_cuenta (
  banco     VARCHAR(100) NOT NULL,
  cuenta_id INT          NOT NULL,
  vigente   TINYINT(1)   NOT NULL DEFAULT 1,                      -- 2026-08-05
  desde     VARCHAR(7)   NULL DEFAULT NULL,                       -- YM; 2026-08-05
  hasta     VARCHAR(7)   NULL DEFAULT NULL,                       -- YM; 2026-08-05
  PRIMARY KEY (banco),
  KEY idx_banco_cuenta_cuenta (cuenta_id),
  CONSTRAINT tr_banco_cuenta_fk_cuenta FOREIGN KEY (cuenta_id) REFERENCES tr_cuentas (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_tarjeta_config (
  cuenta_id          INT         NOT NULL,
  limite_rd          DOUBLE      NOT NULL DEFAULT 0,
  limite_us          DOUBLE      NOT NULL DEFAULT 0,
  dia_corte          INT         NULL DEFAULT NULL,
  dia_pago           INT         NULL DEFAULT NULL,
  override_dop       DOUBLE      NULL DEFAULT NULL, -- balance corrected by hand
  override_dop_fecha VARCHAR(10) NULL DEFAULT NULL, -- ISO, compared as string to files.fecha_corte
  override_usd       DOUBLE      NULL DEFAULT NULL,
  override_usd_fecha VARCHAR(10) NULL DEFAULT NULL, -- ISO
  PRIMARY KEY (cuenta_id),
  CONSTRAINT tr_tarjeta_config_fk_cuenta FOREIGN KEY (cuenta_id) REFERENCES tr_cuentas (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Budget
CREATE TABLE IF NOT EXISTS tr_income_plan (
  id         INT          NOT NULL AUTO_INCREMENT,
  source     VARCHAR(255) NOT NULL,
  month      VARCHAR(10)  NOT NULL,                               -- YM or 'default'
  amount     DOUBLE       NOT NULL DEFAULT 0,
  currency   VARCHAR(10)  NOT NULL DEFAULT 'DOP',
  notes      TEXT,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_income_plan (source(100), month)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_planned_expenses (
  id           INT         NOT NULL AUTO_INCREMENT,
  categoria_id INT         NULL DEFAULT NULL,
  month        VARCHAR(10) NOT NULL,                              -- YM or 'default'
  amount       DOUBLE      NOT NULL DEFAULT 0,
  notes        TEXT,
  created_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_planned_expenses (categoria_id, month),
  CONSTRAINT tr_planned_expenses_fk_cat FOREIGN KEY (categoria_id) REFERENCES tr_categorias (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Settings the user changed in Sistema > Configuración. Keys, types and defaults: lib/config.js.
CREATE TABLE IF NOT EXISTS tr_app_config (
  clave      VARCHAR(80) NOT NULL,
  valor      TEXT        NOT NULL,                                -- JSON
  updated_at TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (clave)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Recurring bills
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS tr_bill_templates (
  id                          INT          NOT NULL AUTO_INCREMENT,
  name                        VARCHAR(255) NOT NULL,
  vendor_name                 VARCHAR(255),
  description                 TEXT,
  category_id                 INT,
  currency_code               VARCHAR(10)  NOT NULL DEFAULT 'DOP',
  default_amount              DOUBLE       NOT NULL DEFAULT 0,
  is_variable_amount          TINYINT      NOT NULL DEFAULT 0,
  recurrence_frequency        VARCHAR(20)  NOT NULL DEFAULT 'monthly',
  recurrence_interval         INT          NOT NULL DEFAULT 1,
  due_day_of_month            INT,
  due_days_after_period_end   INT          DEFAULT 0,
  start_date                  VARCHAR(20)  NOT NULL DEFAULT (DATE(NOW())), -- ISO
  end_date                    VARCHAR(20),                        -- ISO
  auto_create_next_bill       TINYINT      NOT NULL DEFAULT 1,
  auto_create_days_before_due INT          NOT NULL DEFAULT 0,
  autopay_enabled             TINYINT      NOT NULL DEFAULT 0,
  default_payment_account_id  INT,
  grace_days                  INT          NOT NULL DEFAULT 0,
  default_late_fee_amount     DOUBLE       NOT NULL DEFAULT 0,
  is_active                   TINYINT      NOT NULL DEFAULT 1,
  billing_anchor_date         VARCHAR(20),                        -- ISO
  last_generated_for_date     VARCHAR(20),                        -- never written by code
  next_generation_date        VARCHAR(20),                        -- never written by code
  provider_account_number     VARCHAR(100),                       -- set = credit card template
  notes                       TEXT,
  tipo                        VARCHAR(20)  NOT NULL DEFAULT 'gasto', -- 'gasto' | 'ingreso'; 2026-08-22
  excluir_calendario          TINYINT(1)   NOT NULL DEFAULT 0,    -- 2026-08-22
  ajustar_viernes             TINYINT(1)   NOT NULL DEFAULT 0, -- due dates on a weekend move to Friday
  created_at                  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_bt_category (category_id),
  KEY idx_bt_payment_account (default_payment_account_id),
  CONSTRAINT tr_bill_templates_fk_cat     FOREIGN KEY (category_id)                REFERENCES tr_categorias (id) ON DELETE SET NULL,
  CONSTRAINT tr_bill_templates_fk_account FOREIGN KEY (default_payment_account_id) REFERENCES tr_cuentas (id)    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_bill_instances (
  id                           INT          NOT NULL AUTO_INCREMENT,
  bill_template_id             INT          NOT NULL,
  period_label                 VARCHAR(50)  NOT NULL,             -- YM, but also 'adelanto' / 'deposito-1'
  bill_date                    VARCHAR(20),                       -- ISO
  due_date                     VARCHAR(20)  NOT NULL,             -- ISO (compared to CURDATE() in the views)
  service_period_start         VARCHAR(20),
  service_period_end           VARCHAR(20),
  original_amount              DOUBLE       NOT NULL DEFAULT 0,
  adjustments_amount           DOUBLE       NOT NULL DEFAULT 0,
  late_fee_amount              DOUBLE       NOT NULL DEFAULT 0,
  total_amount                 DOUBLE       NOT NULL DEFAULT 0,
  total_amount_usd             DOUBLE       NULL,                 -- 2026-09-08
  minimum_due_amount           DOUBLE,
  minimum_due_amount_usd       DOUBLE       NULL,                 -- 2026-09-08
  statement_balance_amount     DOUBLE,
  statement_balance_amount_usd DOUBLE       NULL,                 -- 2026-09-08
  status                       VARCHAR(20)  NOT NULL DEFAULT 'pending', -- pending|paid|cancelled ('overdue'/'partial' only exist as computed_status)
  source_type                  VARCHAR(20)  NOT NULL DEFAULT 'auto',
  external_reference           VARCHAR(255),
  vendor_name_snapshot         VARCHAR(255),
  name_snapshot                VARCHAR(255) NOT NULL,
  description_snapshot         TEXT,
  attachment_count             INT          NOT NULL DEFAULT 0,   -- never written by code
  last_payment_date            VARCHAR(20),                       -- never written by code
  paid_at                      VARCHAR(30),                       -- 'YYYY-MM-DD HH:MM:SS' via NOW()
  notes                        TEXT,
  created_at                   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_bi_template_period (bill_template_id, period_label(30)),
  CONSTRAINT tr_bill_instances_fk_tpl FOREIGN KEY (bill_template_id) REFERENCES tr_bill_templates (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Files (statements, invoices, evidence share one table via file_type)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS tr_files (
  id                     INT          NOT NULL AUTO_INCREMENT,
  file_name              VARCHAR(255) NOT NULL,
  original_file_name     VARCHAR(255),
  file_type              VARCHAR(50)  NOT NULL,                   -- 'estado' | 'invoice' | 'evidencia'
  mime_type              VARCHAR(100),
  ruta                   TEXT,
  file_size_bytes        INT,
  banco                  VARCHAR(100),                            -- card TERMINAL for cards, bank name for savings
  cuenta                 VARCHAR(100),
  moneda                 VARCHAR(10)  DEFAULT 'DOP',
  tipo_fuente            VARCHAR(20),                             -- 'pdf' | 'csv' | 'xls'
  fecha_desde            VARCHAR(20),                             -- ISO (updateStats converts from DMY)
  fecha_hasta            VARCHAR(20),                             -- ISO
  fecha_corte            VARCHAR(20),                             -- ISO
  mes_estado             VARCHAR(10),                             -- YM
  tx_count               INT          DEFAULT 0,
  fecha_limite_pago      VARCHAR(20),                             -- ISO
  pago_minimo_dop        DOUBLE,
  pago_minimo_usd        DOUBLE,
  balance_corte_dop      DOUBLE,
  balance_corte_usd      DOUBLE,
  total_pagos_dop        DOUBLE       NULL DEFAULT NULL, -- payments listed in the statement
  total_pagos_usd        DOUBLE       NULL DEFAULT NULL, -- payments listed in the statement
  bill_template_id       INT,
  bill_instance_id       INT,
  document_type          VARCHAR(50),
  detected_amount        DOUBLE,
  detected_period_label  VARCHAR(20),                             -- YM (or 'deposito-1')
  provider_name_detected VARCHAR(255),
  external_reference     VARCHAR(255),
  bill_date              VARCHAR(20),                             -- MIXED: DMY (banreservas, alquiler) and ISO (apple, scotiabank)
  due_date               VARCHAR(20),                             -- MIXED: DMY (parsed invoice) and ISO (form)
  notas                  TEXT,
  meta                   TEXT,                                    -- JSON string
  fecha_importacion      DATETIME     DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_files_name (file_name(191)),
  KEY idx_files_template (bill_template_id),
  KEY idx_files_instance (bill_instance_id),
  CONSTRAINT tr_files_fk_tpl  FOREIGN KEY (bill_template_id) REFERENCES tr_bill_templates (id) ON DELETE SET NULL,
  CONSTRAINT tr_files_fk_inst FOREIGN KEY (bill_instance_id) REFERENCES tr_bill_instances (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Ledger
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS tr_movimientos (
  id             INT          NOT NULL AUTO_INCREMENT,
  estado_id      INT,                                             -- id in the old `estados` table; nothing writes it
  fecha          VARCHAR(20),                                     -- DMY
  fecha_us       VARCHAR(20),                                     -- MDY for bank rows, ISO for banco='Amazon'
  concepto       TEXT,
  monto          DOUBLE,                                          -- signed: negative = money out
  moneda         VARCHAR(10)  DEFAULT 'DOP',
  banco          VARCHAR(100),                                    -- card TERMINAL, or bank name for savings
  tarjeta_cuenta VARCHAR(100),
  destino        TEXT,
  total          DOUBLE,
  tipo           VARCHAR(20)  DEFAULT 'gasto',                    -- gasto|ingreso|transferencia|nomina
  beneficiario   VARCHAR(255),
  categoria_id   INT,
  concepto_norm  TEXT,
  origen         VARCHAR(50),
  file_id        INT,
  preliminar     TINYINT      NOT NULL DEFAULT 0,                 -- migrate-email-schema; always 0 since 2026-08-23
  PRIMARY KEY (id),
  UNIQUE KEY idx_mov_dedup (fecha, concepto(120), monto, tarjeta_cuenta(80), banco(80)),
  KEY idx_mov_estado   (estado_id),
  KEY idx_mov_banco    (banco(80)),
  KEY idx_mov_tipo     (tipo),
  KEY idx_mov_fecha    (fecha),
  KEY idx_mov_moneda   (moneda),
  KEY idx_mov_cat      (categoria_id),
  KEY idx_mov_cat_tipo (categoria_id, tipo),
  KEY idx_mov_cn       (concepto_norm(100)),
  KEY idx_mov_preliminar (preliminar),
  KEY idx_mov_file     (file_id),
  CONSTRAINT tr_movimientos_fk_cat    FOREIGN KEY (categoria_id) REFERENCES tr_categorias (id) ON DELETE SET NULL,
  CONSTRAINT tr_movimientos_fk_file   FOREIGN KEY (file_id)      REFERENCES tr_files (id)      ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_transferencias (
  id             INT         NOT NULL AUTO_INCREMENT,
  mov_origen_id  INT         NOT NULL,
  mov_destino_id INT         NOT NULL,
  tipo           VARCHAR(30) NOT NULL DEFAULT 'pago-tarjeta',
  created_at     DATETIME    DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_transferencias_par (mov_origen_id, mov_destino_id),
  KEY idx_transferencias_destino (mov_destino_id),
  CONSTRAINT tr_transferencias_fk_origen  FOREIGN KEY (mov_origen_id)  REFERENCES tr_movimientos (id) ON DELETE CASCADE,
  CONSTRAINT tr_transferencias_fk_destino FOREIGN KEY (mov_destino_id) REFERENCES tr_movimientos (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_bill_payment_allocations (
  id               INT         NOT NULL AUTO_INCREMENT,
  movimiento_id    INT         NOT NULL,
  bill_instance_id INT         NOT NULL,
  allocated_amount DOUBLE      NOT NULL,
  allocation_type  VARCHAR(20) NOT NULL DEFAULT 'payment',        -- payment|auto|reversal
  notes            TEXT,
  created_at       DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_bpa_mov_inst (movimiento_id, bill_instance_id),
  KEY idx_bpa_instance (bill_instance_id),
  CONSTRAINT tr_chk_alloc_amount CHECK (allocated_amount > 0),
  CONSTRAINT tr_bpa_fk_mov  FOREIGN KEY (movimiento_id)    REFERENCES tr_movimientos (id)    ON DELETE CASCADE,
  CONSTRAINT tr_bpa_fk_inst FOREIGN KEY (bill_instance_id) REFERENCES tr_bill_instances (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_cat_rules (
  id               INT          NOT NULL AUTO_INCREMENT,
  pattern          VARCHAR(255) NOT NULL,
  categoria_id     INT          NOT NULL,
  enabled          TINYINT      NOT NULL DEFAULT 1,
  prioridad        INT          NOT NULL DEFAULT 0,
  bill_template_id INT,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_cat_rules_pattern (pattern(191)),
  KEY idx_cat_rules_enabled (enabled),
  KEY idx_cat_rules_cat (categoria_id),
  KEY idx_cat_rules_tpl (bill_template_id),
  CONSTRAINT tr_cat_rules_fk_cat FOREIGN KEY (categoria_id)     REFERENCES tr_categorias (id)     ON DELETE CASCADE,
  CONSTRAINT tr_cat_rules_fk_tpl FOREIGN KEY (bill_template_id) REFERENCES tr_bill_templates (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_file_links (
  id            INT         NOT NULL AUTO_INCREMENT,
  file_id       INT         NOT NULL,
  movimiento_id INT,
  tipo          VARCHAR(30) NOT NULL DEFAULT 'comprobante',
  PRIMARY KEY (id),
  UNIQUE KEY uniq_file_links (file_id, movimiento_id),
  KEY idx_file_links_mov (movimiento_id),
  CONSTRAINT tr_file_links_fk_file FOREIGN KEY (file_id)       REFERENCES tr_files (id)       ON DELETE CASCADE,
  CONSTRAINT tr_file_links_fk_mov  FOREIGN KEY (movimiento_id) REFERENCES tr_movimientos (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Real-time bank notices (email) and their reconciliation
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS tr_email_messages (
  id            INT          NOT NULL AUTO_INCREMENT,
  source        VARCHAR(20)  NOT NULL DEFAULT 'imap',             -- code sends 'n8n'
  account       VARCHAR(255) NOT NULL,
  folder        VARCHAR(255) NOT NULL DEFAULT 'INBOX',
  uid           BIGINT,
  message_id    VARCHAR(512),                                     -- statements use '<Message-ID>#<file name>'
  from_addr     VARCHAR(512),
  subject       VARCHAR(512),
  received_at   DATETIME,                                         -- UTC
  template_id   VARCHAR(100),
  status        VARCHAR(20)  NOT NULL DEFAULT 'pending',          -- pending|parsed|skipped|error|duplicate|statement-imported
  error         TEXT,
  movimiento_id INT,
  aviso_id      INT          NULL DEFAULT NULL,                   -- 2026-08-23
  raw_hash      VARCHAR(64),
  processed_at  DATETIME,                                         -- UTC
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  kind          VARCHAR(20)  NOT NULL DEFAULT 'transaction',
  estado_id     INT          NULL,                                -- holds files.id, NOT estados.id
  PRIMARY KEY (id),
  UNIQUE KEY uniq_msgid (message_id),
  UNIQUE KEY uniq_account_uid (account, folder, uid),
  KEY idx_status (status),
  KEY idx_received (received_at),
  KEY idx_mov (movimiento_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_avisos (
  id               INT          NOT NULL AUTO_INCREMENT,
  fecha            VARCHAR(20)  NOT NULL,                         -- DMY
  fecha_us         VARCHAR(20)  DEFAULT NULL,                     -- MDY
  concepto         TEXT         DEFAULT NULL,
  concepto_norm    TEXT         DEFAULT NULL,
  monto            DOUBLE       NOT NULL,
  moneda           VARCHAR(10)  DEFAULT 'DOP',
  banco            VARCHAR(100) DEFAULT NULL,                     -- bank NAME as received
  tarjeta_cuenta   VARCHAR(100) DEFAULT NULL,                     -- last4 as received
  terminal         VARCHAR(100) NULL DEFAULT NULL,                -- resolved ('VISA-1234'); 2026-08-23
  cuenta_id        INT          NULL DEFAULT NULL,                -- resolved cuentas.id (no FK in the migration)
  destino          TEXT         DEFAULT NULL,
  tipo             VARCHAR(20)  DEFAULT 'gasto',
  categoria_id     INT          DEFAULT NULL,
  origen           VARCHAR(50)  NOT NULL DEFAULT 'email',
  template_id      VARCHAR(100) DEFAULT NULL,
  email_message_id INT          DEFAULT NULL,
  kind             VARCHAR(20)  NOT NULL DEFAULT 'consumo',       -- consumo|autorizacion
  estado           VARCHAR(20)  NOT NULL DEFAULT 'pendiente',     -- pendiente|conciliado|divergente|sin_liquidar|descartado
  movimiento_id    INT          DEFAULT NULL,
  monto_liquidado  DOUBLE       DEFAULT NULL,
  delta            DOUBLE       DEFAULT NULL,
  categoria_dada   INT          DEFAULT NULL,                     -- category this notice gave to its movimiento; taken back when unlinked
  conciliado_at    DATETIME     DEFAULT NULL,
  nota             TEXT         DEFAULT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY idx_avisos_dedup (fecha, concepto(120), monto, tarjeta_cuenta(80), banco(80)),
  KEY idx_avisos_estado   (estado),
  KEY idx_avisos_mov      (movimiento_id),
  KEY idx_avisos_fecha    (fecha),
  KEY idx_avisos_banco    (banco(80)),
  KEY idx_avisos_kind     (kind),
  KEY idx_avisos_email    (email_message_id),
  KEY idx_avisos_terminal (terminal),
  KEY idx_avisos_cuenta   (cuenta_id),
  KEY idx_avisos_cat      (categoria_id),
  CONSTRAINT tr_avisos_ibfk_mov   FOREIGN KEY (movimiento_id)    REFERENCES tr_movimientos (id)    ON DELETE SET NULL,
  CONSTRAINT tr_avisos_ibfk_cat   FOREIGN KEY (categoria_id)     REFERENCES tr_categorias (id)     ON DELETE SET NULL,
  CONSTRAINT tr_avisos_ibfk_email FOREIGN KEY (email_message_id) REFERENCES tr_email_messages (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Amazon
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS tr_amazon_orders (
  id               INT          NOT NULL AUTO_INCREMENT,
  order_id         VARCHAR(100) NOT NULL,
  order_date       VARCHAR(20)  NOT NULL,                         -- ISO
  total_amount     DOUBLE       NOT NULL DEFAULT 0,
  currency         VARCHAR(10)  DEFAULT 'USD',
  status           VARCHAR(50),
  shipping_address TEXT,
  categoria_id     INT,
  notas            TEXT,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_amazon_order (order_id),
  KEY idx_amazon_orders_cat (categoria_id),
  CONSTRAINT tr_amazon_orders_fk_cat FOREIGN KEY (categoria_id) REFERENCES tr_categorias (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS tr_amazon_items (
  id              INT         NOT NULL AUTO_INCREMENT,
  amazon_order_id INT         NOT NULL,
  asin            VARCHAR(20),
  product_name    TEXT        NOT NULL,
  quantity        INT         DEFAULT 1,
  unit_price      DOUBLE      DEFAULT 0,
  item_total      DOUBLE      DEFAULT 0,
  item_tax        DOUBLE      DEFAULT 0,
  ship_date       VARCHAR(20),                                    -- ISO
  categoria_id    INT,
  movimiento_id   INT,
  PRIMARY KEY (id),
  KEY idx_amazon_items_order (amazon_order_id),
  KEY idx_amazon_items_cat (categoria_id),
  KEY idx_amazon_items_mov (movimiento_id),
  CONSTRAINT tr_amazon_items_fk_order FOREIGN KEY (amazon_order_id) REFERENCES tr_amazon_orders (id) ON DELETE CASCADE,
  CONSTRAINT tr_amazon_items_fk_cat   FOREIGN KEY (categoria_id)    REFERENCES tr_categorias (id)    ON DELETE SET NULL,
  CONSTRAINT tr_amazon_items_fk_mov   FOREIGN KEY (movimiento_id)   REFERENCES tr_movimientos (id)   ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Which card charge paid each order. `match_type` keeps the tipo the charge had,
-- to give it back when the order is unlinked.
CREATE TABLE IF NOT EXISTS tr_amazon_matches (
  id              INT         NOT NULL AUTO_INCREMENT,
  amazon_order_id INT         NOT NULL,
  movimiento_id   INT         NOT NULL,
  match_type      VARCHAR(20) DEFAULT 'auto',
  PRIMARY KEY (id),
  UNIQUE KEY uniq_amazon_matches (amazon_order_id, movimiento_id),
  KEY idx_amazon_matches_mov (movimiento_id),
  CONSTRAINT tr_amazon_matches_fk_order FOREIGN KEY (amazon_order_id) REFERENCES tr_amazon_orders (id) ON DELETE CASCADE,
  CONSTRAINT tr_amazon_matches_fk_mov   FOREIGN KEY (movimiento_id)   REFERENCES tr_movimientos (id)   ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

SET FOREIGN_KEY_CHECKS = 1;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. View
-- ─────────────────────────────────────────────────────────────────────────────

-- Ledger plus the bank notices no statement has confirmed (negative id). lib/movimientos.js reads it.
CREATE OR REPLACE VIEW tr_v_movimientos_con_avisos AS
SELECT
  m.id, m.estado_id, m.fecha, m.fecha_us, m.concepto, m.monto, m.moneda,
  m.banco, m.tarjeta_cuenta, m.destino, m.total, m.tipo, m.beneficiario,
  m.categoria_id, m.concepto_norm, m.origen, m.file_id,
  0 AS es_aviso, NULL AS aviso_estado, NULL AS aviso_delta
FROM tr_movimientos m
UNION ALL
SELECT
  -a.id AS id, NULL AS estado_id, a.fecha, a.fecha_us, a.concepto, a.monto, a.moneda,
  a.banco, a.tarjeta_cuenta, a.destino, NULL AS total, a.tipo, NULL AS beneficiario,
  a.categoria_id, a.concepto_norm, a.origen, NULL AS file_id,
  1 AS es_aviso, a.estado AS aviso_estado, a.delta AS aviso_delta
FROM tr_avisos a
WHERE a.estado IN ('pendiente', 'sin_liquidar');
