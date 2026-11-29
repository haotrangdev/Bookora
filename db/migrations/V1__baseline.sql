-- =====================================================================
-- BOOKORA - SCHEMA (MySQL 8.0.16+) - bản gộp, trạng thái cuối cùng
-- Baseline cho Flyway: KHÔNG sửa file này sau khi đã chạy; mọi thay đổi schema viết thành V<n>__<mô_tả>.sql mới.
-- Quy ước: UUID sinh ở tầng ứng dụng (CHAR(36)), thời gian lưu UTC,
--          tiền là số nguyên đồng (DECIMAL(18,0)).
-- =====================================================================
SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------------------------------------------------
-- 1. TÀI KHOẢN & PHÂN QUYỀN
-- ---------------------------------------------------------------------
CREATE TABLE Account (
  accountId       CHAR(36)     NOT NULL,
  email           VARCHAR(100) NOT NULL,                 -- ai_ci => không phân biệt hoa thường
  passwordHash    VARCHAR(255) NULL,
  role            VARCHAR(20)  NOT NULL DEFAULT 'CUSTOMER',
  status          VARCHAR(20)  NOT NULL DEFAULT 'UNVERIFIED',
  emailVerifiedAt DATETIME     NULL,
  googleId        VARCHAR(100) NULL,
  facebookId      VARCHAR(64)  NULL,
  lastLoginAt     DATETIME     NULL,
  termsAcceptedAt DATETIME     NULL,                     -- thời điểm đồng ý chính sách dữ liệu
  lockReason      VARCHAR(255) NULL,
  totpSecret      VARBINARY(100) NULL,                   -- khóa TOTP mã hóa (nhân viên/quản trị)
  totpEnabledAt   DATETIME     NULL,                     -- có giá trị => đăng nhập cần mã 2 lớp
  deletedAt       DATETIME     NULL,                     -- xóa tài khoản & dữ liệu cá nhân (ẩn danh)
  createdAt       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (accountId),
  UNIQUE KEY uq_account_email (email),
  UNIQUE KEY uq_account_google (googleId),
  UNIQUE KEY uq_account_facebookId (facebookId),
  KEY ix_account_status_created (status, createdAt),
  CONSTRAINT ck_account_role   CHECK (role   IN ('CUSTOMER','STAFF','ADMIN')),
  CONSTRAINT ck_account_status CHECK (status IN ('ACTIVE','UNVERIFIED','LOCKED','GUEST')),
  CONSTRAINT ck_account_cred   CHECK (status = 'GUEST' OR passwordHash IS NOT NULL OR googleId IS NOT NULL OR facebookId IS NOT NULL)
) ENGINE=InnoDB;

CREATE TABLE CustomerGroup (                             -- nhóm khách (sỉ, đại lý, thư viện, trường học): giá nhóm = giá niêm yết giảm N%, không cao hơn giá đang bán
  groupCode       VARCHAR(20)  NOT NULL,
  name            VARCHAR(100) NOT NULL,
  discountPercent DECIMAL(5,2) NOT NULL,
  status          VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (groupCode),
  CONSTRAINT ck_cgroup_pct    CHECK (discountPercent > 0 AND discountPercent < 100),
  CONSTRAINT ck_cgroup_status CHECK (status IN ('ACTIVE','INACTIVE'))
) ENGINE=InnoDB;

CREATE TABLE Customer (
  customerId     CHAR(36)      NOT NULL,
  accountId      CHAR(36)      NOT NULL,
  fullName       VARCHAR(100)  NOT NULL,
  phone          VARCHAR(15)   NULL,
  contactEmail   VARCHAR(100)  NULL,                     -- email liên hệ của khách vãng lai (GUEST); Account.email của GUEST là địa chỉ giả
  dateOfBirth    DATE          NULL,
  gender         VARCHAR(10)   NULL,
  riskFlag       BOOLEAN       NOT NULL DEFAULT FALSE,
  riskReviewedAt DATETIME      NULL,                     -- lần cuối nhân viên đặt/gỡ cờ rủi ro; job chỉ tính sự kiện sau mốc này
  groupCode      VARCHAR(20)   NULL,                     -- nhóm khách sỉ / tổ chức (admin gán)
  createdAt      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (customerId),
  UNIQUE KEY uq_customer_account (accountId),
  KEY ix_customer_phone (phone),
  KEY ix_customer_contact_email (contactEmail),
  CONSTRAINT fk_customer_account FOREIGN KEY (accountId) REFERENCES Account(accountId),
  CONSTRAINT fk_customer_group       FOREIGN KEY (groupCode) REFERENCES CustomerGroup(groupCode),
  CONSTRAINT ck_customer_gender  CHECK (gender IS NULL OR gender IN ('Nam','Nữ','Khác'))
) ENGINE=InnoDB;

CREATE TABLE Staff (
  staffId   CHAR(36)     NOT NULL,
  accountId CHAR(36)     NOT NULL,
  fullName  VARCHAR(100) NOT NULL,
  phone     VARCHAR(15)  NULL,
  position  VARCHAR(50)  NOT NULL,                       -- Nhân viên kho / Quản trị viên
  jobRole   VARCHAR(20)  NOT NULL DEFAULT 'GENERAL',     -- bộ quyền mẫu (src/lib/permissions.js); ADMIN luôn đủ quyền
  createdAt DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (staffId),
  UNIQUE KEY uq_staff_account (accountId),
  CONSTRAINT ck_staff_jobrole CHECK (jobRole IN ('GENERAL','MANAGER','WAREHOUSE','CASHIER','SUPPORT','ACCOUNTANT')),
  CONSTRAINT fk_staff_account FOREIGN KEY (accountId) REFERENCES Account(accountId)
) ENGINE=InnoDB;

-- Ghi đè quyền từng nhân viên so với bộ quyền mẫu: GRANT = thêm, DENY = bớt. Đọc ở mỗi request nên có hiệu lực ngay
CREATE TABLE StaffPermission (
  staffId    CHAR(36)    NOT NULL,
  permission VARCHAR(40) NOT NULL,
  effect     VARCHAR(5)  NOT NULL,
  PRIMARY KEY (staffId, permission),
  CONSTRAINT ck_staffperm_effect CHECK (effect IN ('GRANT','DENY')),
  CONSTRAINT fk_staffperm_staff FOREIGN KEY (staffId) REFERENCES Staff(staffId) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Token dùng một lần: xác thực email, đặt lại mật khẩu, đặt mật khẩu lần đầu, xóa tài khoản, nhập tài khoản hoàn tiền
CREATE TABLE AuthToken (
  tokenId     CHAR(36)    NOT NULL,
  accountId   CHAR(36)    NOT NULL,
  tokenType   VARCHAR(30) NOT NULL,
  tokenHash   CHAR(64)    NOT NULL,                      -- SHA-256 của token, không lưu token gốc
  email       VARCHAR(100) NULL,                         -- CLAIM_GUEST: email sẽ trở thành email đăng nhập khi nâng cấp tài khoản GUEST
  expiresAt   DATETIME    NOT NULL,
  usedAt      DATETIME    NULL,
  revokedAt   DATETIME    NULL,                          -- khi yêu cầu link mới, link cũ mất hiệu lực
  createdAt   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tokenId),
  UNIQUE KEY uq_token_hash (tokenHash),
  KEY ix_token_account (accountId, tokenType),
  CONSTRAINT fk_token_account FOREIGN KEY (accountId) REFERENCES Account(accountId),
  CONSTRAINT ck_token_type CHECK (tokenType IN
    ('VERIFY_EMAIL','RESET_PASSWORD','SET_PASSWORD','DELETE_ACCOUNT','CHANGE_EMAIL','CLAIM_GUEST'))
) ENGINE=InnoDB;

-- Phiên đăng nhập (để hủy phiên khi đổi mật khẩu/khóa tài khoản)
CREATE TABLE UserSession (
  sessionId    CHAR(36)     NOT NULL,
  accountId    CHAR(36)     NOT NULL,
  ipAddress    VARCHAR(45)  NULL,
  userAgent    VARCHAR(255) NULL,
  lastActiveAt DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expiresAt    DATETIME     NOT NULL,
  revokedAt    DATETIME     NULL,
  createdAt    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (sessionId),
  KEY ix_session_account (accountId, revokedAt),
  KEY ix_session_expires (expiresAt),
  KEY ix_session_revoked (revokedAt),
  CONSTRAINT fk_session_account FOREIGN KEY (accountId) REFERENCES Account(accountId)
) ENGINE=InnoDB;

-- Đếm đăng nhập sai theo cặp (email, IP)
CREATE TABLE LoginAttempt (
  email       VARCHAR(100) NOT NULL,
  ipAddress   VARCHAR(45)  NOT NULL,
  failedCount INT          NOT NULL DEFAULT 0,
  lockedUntil DATETIME     NULL,
  updatedAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (email, ipAddress),
  CONSTRAINT ck_la_failed CHECK (failedCount >= 0)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 3. SÁCH & DANH MỤC
-- ---------------------------------------------------------------------
CREATE TABLE Series (                                    -- bộ sách (mỗi tập bán độc lập)
  seriesId CHAR(36)     NOT NULL,
  name     VARCHAR(255) NOT NULL,
  PRIMARY KEY (seriesId)
) ENGINE=InnoDB;

CREATE TABLE Publisher (
  publisherId CHAR(36)     NOT NULL,
  name        VARCHAR(150) NOT NULL,
  address     VARCHAR(255) NULL,
  phone       VARCHAR(15)  NULL,
  PRIMARY KEY (publisherId),
  UNIQUE KEY uq_publisher_name (name)
) ENGINE=InnoDB;

CREATE TABLE Author (
  authorId  CHAR(36)     NOT NULL,
  name      VARCHAR(150) NOT NULL,
  biography TEXT         NULL,
  PRIMARY KEY (authorId),
  KEY ix_author_name (name)
) ENGINE=InnoDB;

CREATE TABLE Category (
  categoryId  CHAR(36)     NOT NULL,
  name        VARCHAR(100) NOT NULL,
  parentId    CHAR(36)     NULL,
  description VARCHAR(255) NULL,
  parentKey   CHAR(36)     GENERATED ALWAYS AS (IFNULL(parentId, '')) STORED,  -- UNIQUE coi NULL là khác nhau => dùng khóa này để chặn trùng tên ở cấp gốc
  PRIMARY KEY (categoryId),
  UNIQUE KEY uq_category_name (parentKey, name),
  CONSTRAINT fk_category_parent FOREIGN KEY (parentId) REFERENCES Category(categoryId)
) ENGINE=InnoDB;

CREATE TABLE Work (
  workId      CHAR(36)     NOT NULL,
  title       VARCHAR(255) NOT NULL,
  subtitle    VARCHAR(255) NULL,                         -- phụ đề
  originalTitle VARCHAR(255) NULL,                       -- tên gốc (sách dịch)
  slug        VARCHAR(255) NOT NULL,                     -- đường dẫn thân thiện (chữ thường không dấu, gạch ngang), duy nhất
  description MEDIUMTEXT   NULL,
  language    VARCHAR(20)  NULL,
  seriesId    CHAR(36)     NULL,
  volumeNo    INT          NULL,
  ageMin      TINYINT UNSIGNED NULL,                     -- độ tuổi đọc phù hợp (từ); NULL = không giới hạn
  ageMax      TINYINT UNSIGNED NULL,                     -- (đến)
  searchText  VARCHAR(1000) NULL,                        -- chuỗi đã bỏ dấu (app điền) phục vụ tìm kiếm
  createdAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (workId),
  UNIQUE KEY uq_work_slug (slug),
  KEY ix_work_series (seriesId),
  CONSTRAINT fk_work_series FOREIGN KEY (seriesId) REFERENCES Series(seriesId),
  CONSTRAINT ck_work_age CHECK (ageMin IS NULL OR ageMax IS NULL OR ageMin <= ageMax)
) ENGINE=InnoDB;

CREATE TABLE Shelf (                                     -- vị trí kệ trong cửa hàng vật lý
  shelfId CHAR(36)    NOT NULL,
  code    VARCHAR(20) NOT NULL,                          -- mã kệ in trên kệ, vd "A2-03"
  zone    VARCHAR(80) NOT NULL,                          -- khu/quầy, vd "Văn học Việt Nam"
  floor   TINYINT     NOT NULL DEFAULT 1,
  tiers   TINYINT     NOT NULL DEFAULT 4,
  slots   TINYINT     NOT NULL DEFAULT 8,
  PRIMARY KEY (shelfId),
  UNIQUE KEY uq_shelf_code (code),
  CONSTRAINT ck_shelf_size CHECK (tiers >= 1 AND slots >= 1)
) ENGINE=InnoDB;

CREATE TABLE Edition (
  editionId      CHAR(36)      NOT NULL,
  workId         CHAR(36)      NOT NULL,
  publisherId    CHAR(36)      NOT NULL,
  isbn           VARCHAR(20)   NOT NULL,                 -- ISBN-13 đã chuẩn hóa (chỉ số)
  sku            VARCHAR(20)   NULL,
  format         VARCHAR(30)   NOT NULL,                 -- Bìa mềm / Bìa cứng
  itemType       VARCHAR(10)   NOT NULL DEFAULT 'BOOK',
  listPrice      DECIMAL(18,0) NOT NULL,
  salePrice      DECIMAL(18,0) NULL,                     -- giá KM đang áp dụng (job khuyến mãi cập nhật)
  costPrice      DECIMAL(18,2) NOT NULL DEFAULT 0,       -- giá vốn bình quân (0 khi chưa nhập)
  pageCount      INT           NULL,
  weightGram     INT           NULL,                     -- sách giấy bắt buộc (GHN tính phí)
  lengthMm       INT           NULL,
  widthMm        INT           NULL,
  heightMm       INT           NULL,
  coverImageUrl  VARCHAR(500)  NULL,
  salePromotionId CHAR(36)     NULL,
  shelfId        CHAR(36)      NULL,                     -- kệ đặt sách giấy trong cửa hàng
  shelfTier      TINYINT       NULL,
  shelfSlot      TINYINT       NULL,
  businessStatus VARCHAR(20)   NOT NULL DEFAULT 'ON_SALE',
  publishedYear  INT           NULL,
  publishedDate  DATE          NULL,                     -- ngày xuất bản đầy đủ (publishedYear luôn khớp năm của ngày này khi có)
  editionNo      INT           NULL,                     -- lần tái bản (1 = in lần đầu)
  vatRate        DECIMAL(4,2)  NULL,                     -- thuế suất GTGT (%); NULL = chưa khai báo
  replacedByEditionId CHAR(36) NULL,                     -- ấn bản mới thay thế (khi tái bản / đổi bìa); dùng để gợi ý cho khách
  expectedAt     DATE          NULL,                     -- ngày dự kiến có hàng (sách sắp về), hiển thị cho khách
  recalledAt     DATETIME      NULL,                     -- công tắc khẩn: ấn phẩm bị thu hồi / đình chỉ phát hành
  recallReason   VARCHAR(255)  NULL,
  conditionType  VARCHAR(10)   NOT NULL DEFAULT 'NEW',   -- NEW | USED (sách cũ: ISBN nội bộ 13 số riêng, không đổi trả vì đổi ý / lỗi sách)
  conditionNote  VARCHAR(100)  NULL,                     -- vd "Tương đương 80% hàng mới"
  createdAt      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  onSaleAt DATETIME NULL,
  PRIMARY KEY (editionId),
  UNIQUE KEY uq_edition_isbn (isbn),
  UNIQUE KEY uq_edition_sku (sku),
  UNIQUE KEY uq_edition_shelf_pos (shelfId, shelfTier, shelfSlot),
  KEY ix_edition_work (workId),
  KEY ix_edition_publisher (publisherId),
  KEY ix_edition_shelf (shelfId),
  KEY ix_edition_status_price (businessStatus, listPrice),
  KEY ix_edition_sale_promo (salePromotionId),
  KEY ix_edition_created (createdAt),
  CONSTRAINT fk_edition_work      FOREIGN KEY (workId)      REFERENCES Work(workId),
  CONSTRAINT fk_edition_publisher FOREIGN KEY (publisherId) REFERENCES Publisher(publisherId),
  CONSTRAINT fk_edition_shelf     FOREIGN KEY (shelfId)     REFERENCES Shelf(shelfId),
  CONSTRAINT fk_edition_replaced  FOREIGN KEY (replacedByEditionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_edition_replaced  CHECK (replacedByEditionId IS NULL OR replacedByEditionId <> editionId),
  CONSTRAINT ck_edition_isbn   CHECK (isbn REGEXP '^[0-9]{13}$'),
  CONSTRAINT ck_edition_list   CHECK (listPrice > 0),
  CONSTRAINT ck_edition_cost   CHECK (costPrice >= 0),
  CONSTRAINT ck_edition_sale   CHECK (salePrice IS NULL OR (salePrice > 0 AND salePrice < listPrice)),
  CONSTRAINT ck_edition_weight CHECK (COALESCE(weightGram, 0) > 0),
  CONSTRAINT ck_edition_status CHECK (businessStatus IN ('ON_SALE','HIDDEN','DISCONTINUED')),
  CONSTRAINT ck_edition_cond   CHECK (conditionType IN ('NEW','USED')),
  CONSTRAINT ck_edition_format CHECK (format IN ('Bìa mềm','Bìa cứng','Quà tặng')),
  CONSTRAINT ck_edition_no     CHECK (editionNo IS NULL OR editionNo >= 1),
  CONSTRAINT ck_edition_dims   CHECK ((pageCount IS NULL OR pageCount > 0) AND (lengthMm IS NULL OR lengthMm > 0) AND (widthMm IS NULL OR widthMm > 0) AND (heightMm IS NULL OR heightMm > 0)),
  CONSTRAINT ck_edition_shelf_pos CHECK ((shelfTier IS NULL) = (shelfSlot IS NULL) AND (shelfTier IS NULL OR (shelfTier >= 1 AND shelfSlot >= 1))),
  CONSTRAINT ck_edition_year    CHECK (publishedDate IS NULL OR publishedYear <=> YEAR(publishedDate)),
  CONSTRAINT ck_edition_item CHECK (
    (itemType = 'BOOK' AND format <> 'Quà tặng')
    OR (itemType = 'GIFT' AND format = 'Quà tặng' AND conditionType = 'NEW' AND businessStatus <> 'ON_SALE' AND shelfId IS NULL)
  ),
  CONSTRAINT ck_edition_vat    CHECK (vatRate IS NULL OR (vatRate >= 0 AND vatRate < 100))
) ENGINE=InnoDB;

CREATE TABLE EditionSold (
  editionId   CHAR(36) NOT NULL,
  sold90      INT      NOT NULL DEFAULT 0,
  sold365     INT      NOT NULL DEFAULT 0,
  refreshedAt DATETIME NOT NULL,
  PRIMARY KEY (editionId),
  KEY ix_editionsold_refreshed (refreshedAt),
  CONSTRAINT ck_editionsold_nonneg CHECK (sold90 >= 0 AND sold365 >= 0)
) ENGINE=InnoDB;

CREATE TABLE WorkAuthor (
  workId    CHAR(36)    NOT NULL,
  authorId  CHAR(36)    NOT NULL,
  role      VARCHAR(20) NOT NULL DEFAULT 'AUTHOR',       -- AUTHOR | ILLUSTRATOR | EDITOR | COMPILER | REVIEWER
  sortOrder INT         NOT NULL DEFAULT 0,              -- thứ tự hiển thị (0 = tác giả chính)
  PRIMARY KEY (workId, authorId, role),                  -- một người có thể giữ nhiều vai trò trong cùng tác phẩm (vừa viết vừa vẽ)
  KEY ix_wa_author (authorId),
  CONSTRAINT fk_wa_work   FOREIGN KEY (workId)   REFERENCES Work(workId),
  CONSTRAINT fk_wa_author FOREIGN KEY (authorId) REFERENCES Author(authorId),
  CONSTRAINT ck_wa_role CHECK (role IN ('AUTHOR','ILLUSTRATOR','EDITOR','COMPILER','REVIEWER'))
) ENGINE=InnoDB;

CREATE TABLE EditionTranslator (                          -- dịch giả của ấn bản (nhiều người, có thứ tự); dùng chung bảng Author cho người
  editionId CHAR(36) NOT NULL,
  authorId  CHAR(36) NOT NULL,
  sortOrder INT      NOT NULL DEFAULT 0,
  PRIMARY KEY (editionId, authorId),
  KEY ix_et_author (authorId),
  CONSTRAINT fk_et_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT fk_et_author  FOREIGN KEY (authorId)  REFERENCES Author(authorId)
) ENGINE=InnoDB;

CREATE TABLE WorkCategory (
  workId     CHAR(36) NOT NULL,
  categoryId CHAR(36) NOT NULL,
  PRIMARY KEY (workId, categoryId),
  KEY ix_wc_category (categoryId),
  CONSTRAINT fk_wc_work     FOREIGN KEY (workId)     REFERENCES Work(workId),
  CONSTRAINT fk_wc_category FOREIGN KEY (categoryId) REFERENCES Category(categoryId)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 4. NHÀ CUNG CẤP, TỒN KHO, NHẬP KHO
-- ---------------------------------------------------------------------
CREATE TABLE WorkSlugAlias (                             -- slug cũ của tác phẩm đã bị gộp, để link cũ vẫn mở được
  slug   VARCHAR(255) NOT NULL,
  workId CHAR(36)     NOT NULL,
  PRIMARY KEY (slug),
  KEY ix_wsa_work (workId),
  CONSTRAINT fk_wsa_work FOREIGN KEY (workId) REFERENCES Work(workId)
) ENGINE=InnoDB;

CREATE TABLE WorkTag (                                   -- từ khóa tự do (chữ thường) để lọc và gợi ý: "self-help", "trinh thám"
  workId CHAR(36)    NOT NULL,
  tag    VARCHAR(50) NOT NULL,
  PRIMARY KEY (workId, tag),
  KEY ix_wt_tag (tag),
  CONSTRAINT fk_wt_work FOREIGN KEY (workId) REFERENCES Work(workId)
) ENGINE=InnoDB;

CREATE TABLE EditionImage (                              -- ảnh phụ của ấn bản (bìa sau, ảnh trong sách); ảnh bìa chính vẫn là Edition.coverImageUrl
  imageId   CHAR(36)     NOT NULL,
  editionId CHAR(36)     NOT NULL,
  url       VARCHAR(500) NOT NULL,
  sortOrder INT          NOT NULL DEFAULT 0,
  createdAt DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (imageId),
  KEY ix_ei_edition (editionId, sortOrder),
  CONSTRAINT fk_ei_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId)
) ENGINE=InnoDB;

CREATE TABLE Supplier (
  supplierId CHAR(36)     NOT NULL,
  name       VARCHAR(150) NOT NULL,
  phone      VARCHAR(15)  NOT NULL,
  email      VARCHAR(100) NULL,
  address    VARCHAR(255) NOT NULL,
  leadTimeDays INT        NOT NULL DEFAULT 7,            -- thời gian giao, dùng tính tồn tối thiểu
  defaultDiscountPct DECIMAL(5,2) NULL,                  -- chiết khấu mặc định trên giá bìa (%); NULL = chưa có
  paymentTermDays INT         NULL,                      -- hạn trả riêng của NCC (ngày); NULL = dùng SUPPLIER_PAYMENT_TERM_DAYS
  status     VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (supplierId),
  CONSTRAINT ck_supplier_status CHECK (status IN ('ACTIVE','INACTIVE')),
  CONSTRAINT ck_supplier_disc   CHECK (defaultDiscountPct IS NULL OR (defaultDiscountPct >= 0 AND defaultDiscountPct <= 100)),
  CONSTRAINT ck_supplier_term   CHECK (paymentTermDays IS NULL OR (paymentTermDays >= 0 AND paymentTermDays <= 365)),
  CONSTRAINT ck_supplier_lead CHECK (leadTimeDays >= 0)
) ENGINE=InnoDB;

CREATE TABLE SupplierEdition (                           -- NCC nào cung cấp ấn bản nào và giá nhập thỏa thuận; ưu tiên: unitCost > discountPct > Supplier.defaultDiscountPct
  supplierId  CHAR(36)      NOT NULL,
  editionId   CHAR(36)      NOT NULL,
  discountPct DECIMAL(5,2)  NULL,
  unitCost    DECIMAL(18,2) NULL,
  updatedAt   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (supplierId, editionId),
  KEY ix_se_edition (editionId),
  CONSTRAINT fk_se_supplier FOREIGN KEY (supplierId) REFERENCES Supplier(supplierId),
  CONSTRAINT fk_se_edition  FOREIGN KEY (editionId)  REFERENCES Edition(editionId),
  CONSTRAINT ck_se_disc CHECK (discountPct IS NULL OR (discountPct >= 0 AND discountPct <= 100)),
  CONSTRAINT ck_se_cost CHECK (unitCost IS NULL OR unitCost >= 0)
) ENGINE=InnoDB;

CREATE TABLE Inventory (
  editionId            CHAR(36) NOT NULL,
  qtyOnHand            INT      NOT NULL DEFAULT 0,
  qtyReserved          INT      NOT NULL DEFAULT 0,
  qtyAvailable         INT GENERATED ALWAYS AS (qtyOnHand - qtyReserved) STORED,  -- luôn nhất quán
  qtyPendingInspection INT      NOT NULL DEFAULT 0,
  minStockLevel        INT      NOT NULL DEFAULT 0,
  reorderQty           INT      NULL,
  defaultSupplierId    CHAR(36) NULL,
  minStockOverridden   BOOLEAN  NOT NULL DEFAULT FALSE,  -- giá trị ghi đè không bị tính lại
  reorderOverridden    BOOLEAN  NOT NULL DEFAULT FALSE,
  supplierOverridden   BOOLEAN  NOT NULL DEFAULT FALSE,
  updatedAt            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (editionId),
  KEY ix_inventory_available (qtyAvailable, minStockLevel),
  CONSTRAINT fk_inventory_edition  FOREIGN KEY (editionId)         REFERENCES Edition(editionId),
  CONSTRAINT fk_inventory_supplier FOREIGN KEY (defaultSupplierId) REFERENCES Supplier(supplierId),
  CONSTRAINT ck_inv_onhand   CHECK (qtyOnHand >= 0),
  CONSTRAINT ck_inv_reserved CHECK (qtyReserved >= 0 AND qtyReserved <= qtyOnHand),  -- => khả dụng không âm
  CONSTRAINT ck_inv_pending  CHECK (qtyPendingInspection >= 0),
  CONSTRAINT ck_inv_min      CHECK (minStockLevel >= 0),
  CONSTRAINT ck_inv_reorder CHECK (reorderQty IS NULL OR reorderQty >= 0)
) ENGINE=InnoDB;

-- Không xóa; khi quá lớn thì chia partition theo tháng hoặc chuyển bản cũ sang kho lưu trữ lạnh
CREATE TABLE StockMovement (
  movementId    CHAR(36)     NOT NULL,
  editionId     CHAR(36)     NOT NULL,
  movementType  VARCHAR(30)  NOT NULL,
  quantity      INT          NOT NULL,
  qtyAfter      INT          NOT NULL,
  referenceType VARCHAR(30)  NULL,
  referenceId   CHAR(36)     NULL,
  reason        VARCHAR(255) NULL,
  performedBy   CHAR(36)     NULL,                       -- NULL = hệ thống
  createdAt     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (movementId),
  KEY ix_sm_edition_time (editionId, createdAt),
  KEY ix_sm_ref (referenceType, referenceId),
  CONSTRAINT fk_sm_edition FOREIGN KEY (editionId)   REFERENCES Edition(editionId),
  CONSTRAINT fk_sm_staff   FOREIGN KEY (performedBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_sm_type CHECK (movementType IN
    ('IMPORT','SALE','CANCEL','RETURN','RETURN_TO_WAREHOUSE','ADJUST','DAMAGE','RESTORE','SUPPLIER_RETURN','ISSUE','WRITE_OFF')),
  CONSTRAINT ck_sm_qty CHECK (quantity <> 0 AND qtyAfter >= 0)
) ENGINE=InnoDB;

CREATE TABLE PurchaseOrder (                             -- phiếu đặt hàng nhà cung cấp
  purchaseOrderId CHAR(36)    NOT NULL,
  poCode          VARCHAR(30) NOT NULL,
  supplierId      CHAR(36)    NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  isAuto          BOOLEAN     NOT NULL DEFAULT TRUE,
  createdAt       DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closedAt        DATETIME    NULL,
  closeReason     VARCHAR(255) NULL,
  PRIMARY KEY (purchaseOrderId),
  UNIQUE KEY uq_po_code (poCode),
  KEY ix_po_status (status, createdAt),
  CONSTRAINT fk_po_supplier FOREIGN KEY (supplierId) REFERENCES Supplier(supplierId),
  CONSTRAINT ck_po_status CHECK (status IN ('OPEN','PARTIALLY_RECEIVED','RECEIVED','AUTO_CLOSED','SHORT_CLOSED','CANCELLED'))
) ENGINE=InnoDB;

CREATE TABLE PurchaseOrderDetail (
  poDetailId      CHAR(36) NOT NULL,
  purchaseOrderId CHAR(36) NOT NULL,
  editionId       CHAR(36) NOT NULL,
  qtyOrdered      INT      NOT NULL,
  qtyReceived     INT      NOT NULL DEFAULT 0,
  PRIMARY KEY (poDetailId),
  UNIQUE KEY uq_pod (purchaseOrderId, editionId),
  CONSTRAINT fk_pod_po      FOREIGN KEY (purchaseOrderId) REFERENCES PurchaseOrder(purchaseOrderId),
  CONSTRAINT fk_pod_edition FOREIGN KEY (editionId)       REFERENCES Edition(editionId),
  CONSTRAINT ck_pod_qty CHECK (qtyOrdered > 0 AND qtyReceived >= 0)
) ENGINE=InnoDB;

CREATE TABLE ImportVoucher (
  voucherId       CHAR(36)      NOT NULL,
  voucherCode     VARCHAR(30)   NOT NULL,
  supplierId      CHAR(36)      NOT NULL,
  purchaseOrderId CHAR(36)      NULL,
  importDate      DATE          NOT NULL,
  status          VARCHAR(20)   NOT NULL DEFAULT 'DRAFT',
  totalQuantity   INT           NOT NULL DEFAULT 0,
  totalAmount     DECIMAL(18,2) NULL,
  paidAmount      DECIMAL(18,2) NOT NULL DEFAULT 0,        -- công nợ NCC: đã trả
  extraCost       DECIMAL(18,0) NOT NULL DEFAULT 0,        -- chi phí nhập thêm (vận chuyển, thuế nhập, bảo hiểm): chia theo giá trị dòng vào giá vốn, không vào công nợ NCC
  dueDate         DATE          NULL,                     -- hạn trả NCC (mặc định importDate + SUPPLIER_PAYMENT_TERM_DAYS khi xác nhận)
  createdBy       CHAR(36)      NOT NULL,
  confirmedBy     CHAR(36)      NULL,
  confirmedAt     DATETIME      NULL,
  createdAt       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,   -- phục vụ tự hủy sau 30 ngày
  PRIMARY KEY (voucherId),
  UNIQUE KEY uq_voucher_code (supplierId, voucherCode),   -- không trùng trong cùng nhà cung cấp
  KEY ix_voucher_status (status, createdAt),
  KEY ix_voucher_due (status, dueDate),
  CONSTRAINT fk_iv_supplier  FOREIGN KEY (supplierId)      REFERENCES Supplier(supplierId),
  CONSTRAINT fk_iv_po        FOREIGN KEY (purchaseOrderId) REFERENCES PurchaseOrder(purchaseOrderId),
  CONSTRAINT fk_iv_createdBy FOREIGN KEY (createdBy)       REFERENCES Staff(staffId),
  CONSTRAINT fk_iv_confirmed FOREIGN KEY (confirmedBy)     REFERENCES Staff(staffId),
  CONSTRAINT ck_iv_status CHECK (status IN ('DRAFT','CONFIRMED','CANCELLED')),
  CONSTRAINT ck_iv_paid CHECK (extraCost >= 0 AND paidAmount >= 0 AND (totalAmount IS NULL OR paidAmount <= totalAmount)),
  CONSTRAINT ck_iv_qty CHECK (totalQuantity >= 0)
) ENGINE=InnoDB;

CREATE TABLE SupplierReturn (                            -- phiếu xuất trả NCC
  returnId      CHAR(36)      NOT NULL,
  returnCode    VARCHAR(30)   NOT NULL,
  supplierId    CHAR(36)      NOT NULL,
  voucherId     CHAR(36)      NULL,                      -- phiếu nhập cần trừ nợ; NULL = trừ phiếu có hạn cũ nhất
  reason        VARCHAR(255)  NOT NULL,
  status        VARCHAR(20)   NOT NULL DEFAULT 'DRAFT',
  totalQuantity INT           NOT NULL DEFAULT 0,
  totalAmount   DECIMAL(18,2) NOT NULL DEFAULT 0,
  creditApplied DECIMAL(18,2) NOT NULL DEFAULT 0,        -- phần đã trừ vào công nợ
  refundDue     DECIMAL(18,2) NOT NULL DEFAULT 0,        -- phần NCC phải hoàn lại (hết nợ để trừ)
  refundedAmount DECIMAL(18,2) NOT NULL DEFAULT 0,
  createdBy     CHAR(36)      NOT NULL,
  confirmedBy   CHAR(36)      NULL,
  confirmedAt   DATETIME      NULL,
  createdAt     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (returnId),
  UNIQUE KEY uq_sr_code (returnCode),
  KEY ix_sr_supplier (supplierId, createdAt),
  CONSTRAINT fk_sr_supplier  FOREIGN KEY (supplierId)  REFERENCES Supplier(supplierId),
  CONSTRAINT fk_sr_voucher   FOREIGN KEY (voucherId)   REFERENCES ImportVoucher(voucherId),
  CONSTRAINT fk_sr_createdBy FOREIGN KEY (createdBy)   REFERENCES Staff(staffId),
  CONSTRAINT fk_sr_confirmed FOREIGN KEY (confirmedBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_sr_refunded CHECK (refundedAmount >= 0 AND refundedAmount <= refundDue),
  CONSTRAINT ck_sr_status CHECK (status IN ('DRAFT','CONFIRMED','CANCELLED')),
  CONSTRAINT ck_sr_amounts CHECK (creditApplied >= 0 AND refundDue >= 0 AND creditApplied + refundDue <= totalAmount),
  CONSTRAINT ck_sr_qty CHECK (totalQuantity >= 0)
) ENGINE=InnoDB;

CREATE TABLE SupplierReturnDetail (
  detailId  CHAR(36)      NOT NULL,
  returnId  CHAR(36)      NOT NULL,
  editionId CHAR(36)      NOT NULL,
  quantity  INT           NOT NULL,
  unitCost  DECIMAL(18,2) NOT NULL,
  lineTotal DECIMAL(18,2) NOT NULL,
  PRIMARY KEY (detailId),
  UNIQUE KEY uq_srd (returnId, editionId),
  CONSTRAINT fk_srd_return  FOREIGN KEY (returnId)  REFERENCES SupplierReturn(returnId),
  CONSTRAINT fk_srd_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_srd CHECK (quantity > 0 AND unitCost >= 0 AND lineTotal = quantity * unitCost)
) ENGINE=InnoDB;

CREATE TABLE SupplierPayment (                           -- lịch sử trả tiền NCC (chỉ ghi thêm)
  paymentId  CHAR(36)      NOT NULL,
  voucherId  CHAR(36)      NOT NULL,
  supplierId CHAR(36)      NOT NULL,
  paidAt     DATE          NOT NULL,
  amount     DECIMAL(18,2) NOT NULL,
  method     VARCHAR(20)   NULL,
  reference  VARCHAR(100)  NULL,
  batchId    CHAR(36)      NULL,
  note       VARCHAR(255)  NULL,
  returnId   CHAR(36)      NULL,                      -- khác NULL = khoản trừ nợ do trả hàng NCC, không phải tiền chi
  createdBy  CHAR(36)      NOT NULL,
  createdAt  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  voidedAt   DATETIME      NULL,
  voidedBy   CHAR(36)      NULL,
  voidReason VARCHAR(255)  NULL,
  PRIMARY KEY (paymentId),
  KEY ix_sp_supplier (supplierId, paidAt),
  KEY ix_sp_voucher (voucherId),
  KEY ix_sp_batch (batchId),
  CONSTRAINT fk_supay_voucher FOREIGN KEY (voucherId)  REFERENCES ImportVoucher(voucherId),
  CONSTRAINT fk_supay_supplier FOREIGN KEY (supplierId) REFERENCES Supplier(supplierId),
  CONSTRAINT fk_supay_staff FOREIGN KEY (createdBy)  REFERENCES Staff(staffId),
  CONSTRAINT fk_supay_return FOREIGN KEY (returnId)  REFERENCES SupplierReturn(returnId),
  CONSTRAINT fk_supay_voider FOREIGN KEY (voidedBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_sp_amount CHECK (amount > 0),
  CONSTRAINT ck_sp_method CHECK (method IS NULL OR method IN ('CASH','BANK_TRANSFER')),
  CONSTRAINT ck_sp_void CHECK ((voidedAt IS NULL) = (voidedBy IS NULL))
) ENGINE=InnoDB;

CREATE TABLE ImportVoucherDetail (
  detailId  CHAR(36)      NOT NULL,
  voucherId CHAR(36)      NOT NULL,
  editionId CHAR(36)      NOT NULL,
  quantity  INT           NOT NULL,
  unitCost  DECIMAL(18,2) NOT NULL,
  lineTotal DECIMAL(18,2) NOT NULL,
  lotCode   VARCHAR(40)   NULL,
  PRIMARY KEY (detailId),
  KEY ix_ivd_voucher (voucherId),
  KEY ix_ivd_edition (editionId),
  CONSTRAINT fk_ivd_voucher FOREIGN KEY (voucherId) REFERENCES ImportVoucher(voucherId),
  CONSTRAINT fk_ivd_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_ivd CHECK (quantity > 0 AND unitCost >= 0 AND lineTotal = quantity * unitCost)
) ENGINE=InnoDB;

CREATE TABLE CostAdjustment (                            -- phiếu điều chỉnh giá nhập (phiếu gốc không bị sửa)
  adjustmentId   CHAR(36)      NOT NULL,
  voucherId      CHAR(36)      NOT NULL,
  detailId       CHAR(36)      NOT NULL,
  editionId      CHAR(36)      NOT NULL,
  oldUnitCost    DECIMAL(18,2) NOT NULL,
  newUnitCost    DECIMAL(18,2) NOT NULL,
  costBefore     DECIMAL(18,2) NOT NULL,                 -- giá vốn bình quân trước/sau
  costAfter      DECIMAL(18,2) NOT NULL,
  reason         VARCHAR(255)  NOT NULL,
  attachmentUrl  VARCHAR(500)  NULL,
  createdBy      CHAR(36)      NOT NULL,                 -- chỉ quản trị viên
  createdAt      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (adjustmentId),
  CONSTRAINT fk_ca_voucher FOREIGN KEY (voucherId) REFERENCES ImportVoucher(voucherId),
  CONSTRAINT fk_ca_detail  FOREIGN KEY (detailId)  REFERENCES ImportVoucherDetail(detailId),
  CONSTRAINT fk_ca_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT fk_ca_staff   FOREIGN KEY (createdBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_ca_cost CHECK (oldUnitCost >= 0 AND newUnitCost >= 0 AND costBefore >= 0 AND costAfter >= 0)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 5. GIỎ HÀNG, ĐỊA CHỈ
-- ---------------------------------------------------------------------
CREATE TABLE CartItem (
  cartItemId CHAR(36)     NOT NULL,
  customerId CHAR(36)     NULL,
  sessionId  VARCHAR(100) NULL,
  editionId  CHAR(36)     NOT NULL,
  quantity   INT          NOT NULL,
  priceAtAdd DECIMAL(18,0) NULL,                          -- giá lúc thêm, để báo đổi giá khi mở lại giỏ
  remindedAt DATETIME     NULL,                           -- đã gửi email nhắc giỏ bỏ quên; sửa giỏ thì xóa
  addedAt    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (cartItemId),
  UNIQUE KEY uq_cart_customer (customerId, editionId),   -- NULL không vi phạm => khách vãng lai dùng key dưới
  UNIQUE KEY uq_cart_session  (sessionId, editionId),
  KEY ix_cart_updated (updatedAt),
  CONSTRAINT fk_cart_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId),
  CONSTRAINT fk_cart_edition  FOREIGN KEY (editionId)  REFERENCES Edition(editionId),
  CONSTRAINT ck_cart_owner CHECK (customerId IS NOT NULL OR sessionId IS NOT NULL),
  CONSTRAINT ck_cart_qty   CHECK (quantity BETWEEN 1 AND 100000),
  CONSTRAINT ck_cart_price CHECK (priceAtAdd IS NULL OR priceAtAdd >= 0)
) ENGINE=InnoDB;

CREATE TABLE Preorder (                                 -- đăng ký đặt trước sách hết hàng/sắp về: xếp hàng báo ưu tiên, không giữ cứng hàng
  preorderId CHAR(36)    NOT NULL,
  customerId CHAR(36)    NOT NULL,
  editionId  CHAR(36)    NOT NULL,
  quantity   INT         NOT NULL DEFAULT 1,
  status     VARCHAR(20) NOT NULL DEFAULT 'WAITING',
  createdAt  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,    -- thứ tự hàng đợi (FIFO)
  notifiedAt DATETIME    NULL,
  expiresAt  DATETIME    NULL,                                  -- hết hạn ưu tiên thì nhường người kế tiếp
  PRIMARY KEY (preorderId),
  UNIQUE KEY uq_preorder (customerId, editionId),
  KEY ix_preorder_queue (editionId, status, createdAt),
  CONSTRAINT fk_pre_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId),
  CONSTRAINT fk_pre_edition  FOREIGN KEY (editionId)  REFERENCES Edition(editionId),
  CONSTRAINT ck_pre_status CHECK (status IN ('WAITING','NOTIFIED','FULFILLED','CANCELLED','EXPIRED')),
  CONSTRAINT ck_pre_qty CHECK (quantity > 0)
) ENGINE=InnoDB;

CREATE TABLE Address (
  addressId     CHAR(36)     NOT NULL,
  customerId    CHAR(36)     NOT NULL,
  receiverName  VARCHAR(100) NOT NULL,
  phone         VARCHAR(15)  NOT NULL,
  province      VARCHAR(100) NOT NULL,
  district      VARCHAR(100) NULL,
  ward          VARCHAR(100) NOT NULL,
  ghnProvinceId INT          NULL,                       -- mã địa giới GHN
  ghnDistrictId INT          NULL,
  ghnWardCode   VARCHAR(20)  NULL,
  detail        VARCHAR(255) NOT NULL,
  isDefault     BOOLEAN      NOT NULL DEFAULT FALSE,
  needsConfirm  BOOLEAN      NOT NULL DEFAULT FALSE,
  lastUsedAt    DATETIME     NULL,                       -- chọn địa chỉ mặc định mới khi xóa mặc định
  PRIMARY KEY (addressId),
  KEY ix_address_customer (customerId),
  CONSTRAINT fk_address_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 6. KHUYẾN MÃI & MÃ GIẢM GIÁ
-- ---------------------------------------------------------------------
CREATE TABLE DiscountCode (
  discountCodeId   CHAR(36)      NOT NULL,
  code             VARCHAR(30)   NOT NULL,
  type             VARCHAR(20)   NOT NULL,
  value            DECIMAL(18,2) NOT NULL,
  minOrderValue    DECIMAL(18,0) NULL,
  maxDiscount      DECIMAL(18,0) NULL,
  totalUsageLimit  INT           NULL,
  perCustomerLimit INT           NULL,
  customerId       CHAR(36)      NULL,                    -- mã riêng của một khách (sinh nhật...); NULL = ai cũng dùng được
  perPhoneLimit    INT           NULL,                    -- lượt tối đa mỗi SĐT nhận hàng (chống nhiều tài khoản cùng người)
  usedCount        INT           NOT NULL DEFAULT 0,
  excludeOnSale    BOOLEAN       NOT NULL DEFAULT FALSE,  -- không áp dụng cho sách đang KM
  startAt          DATETIME      NOT NULL,
  endAt            DATETIME      NOT NULL,
  status           VARCHAR(20)   NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (discountCodeId),
  UNIQUE KEY uq_discount_code (code),
  KEY ix_discount_customer (customerId),
  CONSTRAINT fk_discount_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId),
  CONSTRAINT ck_dc_type   CHECK (type IN ('PERCENT','FIXED','FREESHIP')),
  CONSTRAINT ck_dc_value  CHECK (value > 0 AND (type <> 'PERCENT' OR value < 100) AND (type <> 'FREESHIP' OR value <= 100)),
  CONSTRAINT ck_dc_time   CHECK (startAt < endAt),
  CONSTRAINT ck_dc_used   CHECK (usedCount >= 0 AND (totalUsageLimit IS NULL OR usedCount <= totalUsageLimit)),
  CONSTRAINT ck_dc_status CHECK (status IN ('ACTIVE','INACTIVE','EXPIRED')),
  CONSTRAINT ck_dc_limits CHECK ((minOrderValue IS NULL OR minOrderValue >= 0) AND (maxDiscount IS NULL OR maxDiscount >= 0) AND (perCustomerLimit IS NULL OR perCustomerLimit > 0) AND (perPhoneLimit IS NULL OR perPhoneLimit > 0))
) ENGINE=InnoDB;

CREATE TABLE DiscountCodeCategory (                      -- phạm vi thể loại (không có dòng = toàn bộ sách)
  discountCodeId CHAR(36) NOT NULL,
  categoryId     CHAR(36) NOT NULL,
  PRIMARY KEY (discountCodeId, categoryId),
  CONSTRAINT fk_dcc_code     FOREIGN KEY (discountCodeId) REFERENCES DiscountCode(discountCodeId),
  CONSTRAINT fk_dcc_category FOREIGN KEY (categoryId)     REFERENCES Category(categoryId)
) ENGINE=InnoDB;

CREATE TABLE Promotion (
  promotionId     CHAR(36)      NOT NULL,
  name            VARCHAR(150)  NOT NULL,
  scopeType       VARCHAR(20)   NOT NULL,
  discountType    VARCHAR(20)   NOT NULL,
  discountValue   DECIMAL(18,2) NOT NULL,
  startAt         DATETIME      NOT NULL,
  endAt           DATETIME      NOT NULL,
  status          VARCHAR(20)   NOT NULL DEFAULT 'ACTIVE',
  allowBelowCost  BOOLEAN       NOT NULL DEFAULT FALSE,
  belowCostReason VARCHAR(255)  NULL,                    -- bắt buộc khi bán lỗ
  maxQty          INT           NULL,                    -- flash sale: tổng số lượng tối đa bán theo giá KM (NULL = không giới hạn)
  createdBy       CHAR(36)      NOT NULL,
  createdAt       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (promotionId),
  KEY ix_promo_time (status, startAt, endAt),
  CONSTRAINT fk_promo_staff FOREIGN KEY (createdBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_promo_scope  CHECK (scopeType IN ('EDITION','CATEGORY','PUBLISHER','ISBN_LIST')),
  CONSTRAINT ck_promo_dtype  CHECK (discountType IN ('PERCENT','FIXED')),
  CONSTRAINT ck_promo_value  CHECK (discountValue > 0 AND (discountType <> 'PERCENT' OR discountValue < 100)),
  CONSTRAINT ck_promo_time   CHECK (startAt < endAt),
  CONSTRAINT ck_promo_status CHECK (status IN ('ACTIVE','INACTIVE','EXPIRED')),
  CONSTRAINT ck_promo_loss   CHECK (allowBelowCost = FALSE OR belowCostReason IS NOT NULL),
  CONSTRAINT ck_promo_maxqty CHECK (maxQty IS NULL OR maxQty > 0)
) ENGINE=InnoDB;

ALTER TABLE Edition ADD CONSTRAINT fk_edition_promo FOREIGN KEY (salePromotionId) REFERENCES Promotion(promotionId);

CREATE TABLE PromotionTarget (                           -- targetId = editionId/categoryId/publisherId tùy scopeType
  promotionId CHAR(36) NOT NULL,
  targetId    CHAR(36) NOT NULL,
  PRIMARY KEY (promotionId, targetId),
  KEY ix_pt_target (targetId),
  CONSTRAINT fk_pt_promo FOREIGN KEY (promotionId) REFERENCES Promotion(promotionId)
) ENGINE=InnoDB;

CREATE TABLE GiftRule (                                  -- quà tặng kèm: mua sách X (số lượng) và/hoặc đơn đạt giá trị => tặng sách giấy Y
  giftRuleId       CHAR(36)      NOT NULL,
  name             VARCHAR(150)  NOT NULL,
  giftEditionId    CHAR(36)      NOT NULL,
  giftQty          INT           NOT NULL DEFAULT 1,
  triggerEditionId CHAR(36)      NULL,
  triggerQty       INT           NOT NULL DEFAULT 1,
  minSubtotal      DECIMAL(18,0) NOT NULL DEFAULT 0,       -- tiền hàng trước giảm giá
  maxGifts         INT           NULL,                     -- ngân sách quà (NULL = không giới hạn)
  startAt          DATETIME      NULL,
  endAt            DATETIME      NULL,
  status           VARCHAR(20)   NOT NULL DEFAULT 'ACTIVE',
  createdBy        CHAR(36)      NULL,
  createdAt        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (giftRuleId),
  KEY ix_gift_status (status, startAt, endAt),
  CONSTRAINT fk_gift_edition  FOREIGN KEY (giftEditionId)    REFERENCES Edition(editionId),
  CONSTRAINT fk_gift_trigger  FOREIGN KEY (triggerEditionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_gift_qty      CHECK (giftQty BETWEEN 1 AND 100 AND triggerQty BETWEEN 1 AND 1000 AND minSubtotal >= 0),
  CONSTRAINT ck_gift_max      CHECK (maxGifts IS NULL OR maxGifts > 0),
  CONSTRAINT ck_gift_cond     CHECK (triggerEditionId IS NOT NULL OR minSubtotal > 0),
  CONSTRAINT ck_gift_time     CHECK (startAt IS NULL OR endAt IS NULL OR startAt < endAt),
  CONSTRAINT ck_gift_status   CHECK (status IN ('ACTIVE','INACTIVE'))
) ENGINE=InnoDB;

CREATE TABLE Bundle (
  bundleId      CHAR(36)      NOT NULL,
  name          VARCHAR(150)  NOT NULL,
  description   VARCHAR(500)  NULL,
  bundlePrice   DECIMAL(18,0) NOT NULL,
  startAt       DATETIME      NULL,
  endAt         DATETIME      NULL,
  status        VARCHAR(20)   NOT NULL DEFAULT 'ACTIVE',
  createdBy     CHAR(36)      NULL,
  createdAt     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (bundleId),
  KEY ix_bundle_status (status, startAt, endAt),
  CONSTRAINT ck_bundle_price  CHECK (bundlePrice > 0),
  CONSTRAINT ck_bundle_time   CHECK (startAt IS NULL OR endAt IS NULL OR startAt < endAt),
  CONSTRAINT ck_bundle_status CHECK (status IN ('ACTIVE','INACTIVE'))
) ENGINE=InnoDB;

CREATE TABLE BundleItem (
  bundleId  CHAR(36) NOT NULL,
  editionId CHAR(36) NOT NULL,
  quantity  INT      NOT NULL DEFAULT 1,
  PRIMARY KEY (bundleId, editionId),
  KEY ix_bundleitem_edition (editionId),
  CONSTRAINT fk_bi_bundle  FOREIGN KEY (bundleId)  REFERENCES Bundle(bundleId) ON DELETE CASCADE,
  CONSTRAINT fk_bi_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_bi_qty CHECK (quantity BETWEEN 1 AND 100000)
) ENGINE=InnoDB;

CREATE TABLE GhnProvince (
  provinceId INT NOT NULL, name VARCHAR(150) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (provinceId)) ENGINE=InnoDB;
CREATE TABLE GhnDistrict (
  districtId INT NOT NULL, provinceId INT NOT NULL, name VARCHAR(150) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (districtId), KEY ix_gd_province (provinceId)) ENGINE=InnoDB;
CREATE TABLE GhnProvinceV2 (
  provinceId INT NOT NULL, name VARCHAR(150) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (provinceId)) ENGINE=InnoDB;

CREATE TABLE GhnWardV2 (
  wardId INT NOT NULL, provinceId INT NOT NULL, name VARCHAR(150) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (wardId), KEY ix_gw2_province (provinceId)) ENGINE=InnoDB;

CREATE TABLE GhnWard (
  districtId INT NOT NULL, wardCode VARCHAR(20) NOT NULL, name VARCHAR(150) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (districtId, wardCode)) ENGINE=InnoDB;

-- Bán tại quầy: trừ tồn kho ngay (StockMovement SALE, referenceType POS_SALE); hủy hóa đơn => cộng lại (RETURN)
CREATE TABLE PosShift (
  shiftId      CHAR(36)      NOT NULL,
  staffId      CHAR(36)      NOT NULL,
  status       VARCHAR(10)   NOT NULL DEFAULT 'OPEN',
  openingCash  DECIMAL(18,0) NOT NULL,
  expectedCash DECIMAL(18,0) NULL,                       -- chốt ca: tiền đầu ca + tiền mặt các hóa đơn COMPLETED trong ca
  countedCash  DECIMAL(18,0) NULL,
  difference   DECIMAL(18,0) NULL,                       -- countedCash - expectedCash (âm = thiếu tiền)
  note         VARCHAR(255)  NULL,
  openedAt     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closedAt     DATETIME      NULL,
  openStaffId  CHAR(36) GENERATED ALWAYS AS (IF(status = 'OPEN', staffId, NULL)) STORED,
  PRIMARY KEY (shiftId),
  UNIQUE KEY uq_posshift_open (openStaffId),             -- mỗi nhân viên chỉ một ca đang mở
  KEY ix_posshift_staff (staffId, openedAt),
  KEY ix_posshift_closed (closedAt),
  CONSTRAINT fk_posshift_staff FOREIGN KEY (staffId) REFERENCES Staff(staffId),
  CONSTRAINT ck_posshift_status CHECK (status IN ('OPEN','CLOSED')),
  CONSTRAINT ck_posshift_cash CHECK (openingCash >= 0 AND (countedCash IS NULL OR countedCash >= 0))
) ENGINE=InnoDB;

CREATE TABLE PosSale (
  saleId        CHAR(36)      NOT NULL,
  saleCode      VARCHAR(20)   NOT NULL,
  customerId    CHAR(36)      NULL,                      -- NULL = khách vãng lai
  staffId       CHAR(36)      NOT NULL,
  shiftId       CHAR(36)      NOT NULL,
  paymentMethod VARCHAR(20)   NOT NULL,
  totalAmount   DECIMAL(18,0) NOT NULL,
  discountAmount DECIMAL(18,0) NOT NULL DEFAULT 0,        -- giảm giá combo + giảm tay; totalAmount là số tiền thực thu
  manualDiscount DECIMAL(18,0) NOT NULL DEFAULT 0,        -- phần giảm tay (đã nằm trong discountAmount), cần quyền pos.discount
  discountReason VARCHAR(255)  NULL,
  note          VARCHAR(255)  NULL,
  status        VARCHAR(20)   NOT NULL DEFAULT 'COMPLETED',
  voidReason    VARCHAR(255)  NULL,
  voidedAt      DATETIME      NULL,
  voidedShiftId CHAR(36)      NULL,                      -- ca ghi nhận hoàn tiền (khác ca bán nếu hủy sau khi chốt ca)
  createdAt     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (saleId),
  UNIQUE KEY uq_possale_code (saleCode),
  KEY ix_possale_time (createdAt),
  KEY ix_possale_shift (shiftId),
  CONSTRAINT fk_possale_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId),
  CONSTRAINT fk_possale_staff    FOREIGN KEY (staffId)    REFERENCES Staff(staffId),
  CONSTRAINT fk_possale_shift    FOREIGN KEY (shiftId)    REFERENCES PosShift(shiftId),
  CONSTRAINT fk_possale_vshift   FOREIGN KEY (voidedShiftId) REFERENCES PosShift(shiftId),
  CONSTRAINT ck_possale_pay    CHECK (paymentMethod IN ('CASH','TRANSFER','CARD','MIXED')),
  CONSTRAINT ck_possale_status CHECK (status IN ('COMPLETED','VOIDED')),
  CONSTRAINT ck_possale_total  CHECK (totalAmount >= 0),
  CONSTRAINT ck_possale_discount CHECK (discountAmount >= 0 AND manualDiscount >= 0)
) ENGINE=InnoDB;

CREATE TABLE PosSalePayment (                            -- [+] tiền thu theo phương thức; hóa đơn một phương thức có đúng một dòng, chia nhiều phương thức thì PosSale.paymentMethod = 'MIXED'
  saleId  CHAR(36)      NOT NULL,
  method  VARCHAR(20)   NOT NULL,
  amount  DECIMAL(18,0) NOT NULL,
  PRIMARY KEY (saleId, method),
  CONSTRAINT fk_pospay_sale FOREIGN KEY (saleId) REFERENCES PosSale(saleId),
  CONSTRAINT ck_pospay CHECK (method IN ('CASH','TRANSFER','CARD') AND amount > 0)
) ENGINE=InnoDB;

CREATE TABLE PosSaleItem (
  saleItemId CHAR(36)      NOT NULL,
  saleId     CHAR(36)      NOT NULL,
  editionId  CHAR(36)      NOT NULL,
  quantity   INT           NOT NULL,
  unitPrice  DECIMAL(18,0) NOT NULL,
  costPrice  DECIMAL(18,2) NOT NULL DEFAULT 0,
  lineTotal  DECIMAL(18,0) NOT NULL,
  vatRate    DECIMAL(4,2)  NULL,
  promotionId CHAR(36)     NULL,
  PRIMARY KEY (saleItemId),
  UNIQUE KEY uq_possaleitem (saleId, editionId),
  KEY ix_psi_promo (promotionId),
  CONSTRAINT fk_psi_sale    FOREIGN KEY (saleId)    REFERENCES PosSale(saleId),
  CONSTRAINT fk_psi_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_psi_vat CHECK (vatRate IS NULL OR (vatRate >= 0 AND vatRate < 100)),
  CONSTRAINT ck_psi CHECK (quantity > 0 AND unitPrice >= 0 AND lineTotal = unitPrice * quantity),
  CONSTRAINT ck_posi_cost CHECK (costPrice >= 0)
) ENGINE=InnoDB;

-- Trả lại một phần hóa đơn quầy (khách mua nhiều cuốn, trả bớt). Hoàn tiền ghi vào ca đang mở của người thực hiện.
CREATE TABLE PosSaleReturn (
  returnId  CHAR(36)      NOT NULL,
  saleId    CHAR(36)      NOT NULL,
  shiftId   CHAR(36)      NOT NULL,                      -- ca ghi nhận hoàn tiền
  staffId   CHAR(36)      NOT NULL,
  amount    DECIMAL(18,0) NOT NULL,                      -- tiền hoàn cho khách, chia theo tỷ lệ các phương thức đã thu
  cashAmount DECIMAL(18,0) NOT NULL DEFAULT 0,           -- phần hoàn bằng tiền mặt (trừ vào két ca)
  reason    VARCHAR(255)  NOT NULL,
  createdAt DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (returnId),
  KEY ix_posret_sale (saleId),
  KEY ix_posret_shift (shiftId),
  KEY ix_posret_time (createdAt),
  CONSTRAINT fk_posret_sale  FOREIGN KEY (saleId)  REFERENCES PosSale(saleId),
  CONSTRAINT fk_posret_shift FOREIGN KEY (shiftId) REFERENCES PosShift(shiftId),
  CONSTRAINT fk_posret_staff FOREIGN KEY (staffId) REFERENCES Staff(staffId),
  CONSTRAINT ck_posret_amount CHECK (amount >= 0),
  CONSTRAINT ck_posret_cash CHECK (cashAmount >= 0)
) ENGINE=InnoDB;

CREATE TABLE PosSaleReturnItem (
  returnId  CHAR(36)      NOT NULL,
  editionId CHAR(36)      NOT NULL,
  quantity  INT           NOT NULL,
  PRIMARY KEY (returnId, editionId),
  CONSTRAINT fk_posri_return  FOREIGN KEY (returnId)  REFERENCES PosSaleReturn(returnId),
  CONSTRAINT fk_posri_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_posri_qty CHECK (quantity > 0)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 8. ĐƠN HÀNG, THANH TOÁN, VẬN CHUYỂN, TRẢ HÀNG, HOÀN TIỀN
-- ---------------------------------------------------------------------
CREATE TABLE Orders (                                    -- "Order" là từ khóa SQL nên đặt tên Orders
  orderId                 CHAR(36)      NOT NULL,
  orderCode               VARCHAR(20)   NOT NULL,
  customerId              CHAR(36)      NOT NULL,
  orderStatus             VARCHAR(30)   NOT NULL,
  paymentStatus           VARCHAR(30)   NOT NULL DEFAULT 'UNPAID',
  shippingStatus          VARCHAR(30)   NOT NULL DEFAULT 'NOT_CREATED',
  subtotal                DECIMAL(18,0) NOT NULL,
  discountAmount          DECIMAL(18,0) NOT NULL DEFAULT 0,
  shippingFee             DECIMAL(18,0) NOT NULL DEFAULT 0,
  totalAmount             DECIMAL(18,0) NOT NULL,
  paymentMethod           VARCHAR(20)   NOT NULL,
  fulfillment             VARCHAR(10)   NOT NULL DEFAULT 'SHIP',
  discountCodeId          CHAR(36)      NULL,
  shipDiscountCodeId      CHAR(36)      NULL,
  shipDiscountAmount      DECIMAL(18,0) NOT NULL DEFAULT 0,
  shippingAddressSnapshot JSON          NOT NULL,
  note                    VARCHAR(500)  NULL,
  idempotencyKey          VARCHAR(64)   NULL,              -- gửi lại do lỗi mạng không tạo đơn trùng
  paymentExpiresAt        DATETIME      NULL,              -- hạn thanh toán (30 phút)
  cancelReason            VARCHAR(255)  NULL,
  deliveredAt             DATETIME      NULL,              -- GHN báo đã giao: mốc 7 ngày trả hàng / 90 ngày đánh giá
  reviewRemindedAt        DATETIME      NULL,              -- đã gửi email nhắc đánh giá (một lần cho mỗi đơn)
  stockRestoredAt         DATETIME      NULL,              -- đảm bảo hoàn kho đúng một lần
  discountReturnedAt      DATETIME      NULL,              -- đảm bảo trả lượt mã đúng một lần
  createdAt               DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmedAt             DATETIME      NULL,
  pickupReadyAt           DATETIME      NULL,              -- nhận tại quầy: mốc sẵn sàng, tính hạn giữ hàng
  completedAt             DATETIME      NULL,
  PRIMARY KEY (orderId),
  UNIQUE KEY uq_order_code (orderCode),
  UNIQUE KEY uq_order_idem (customerId, idempotencyKey),
  KEY ix_order_customer (customerId, createdAt),
  KEY ix_order_created (createdAt, orderId),            -- keyset danh sách đơn của nhân viên
  KEY ix_order_status (orderStatus, confirmedAt),
  KEY ix_order_payexp (orderStatus, paymentExpiresAt),
  KEY ix_order_status_completed (orderStatus, completedAt),
  KEY ix_order_review_remind (orderStatus, reviewRemindedAt, deliveredAt),
  CONSTRAINT fk_order_customer FOREIGN KEY (customerId)     REFERENCES Customer(customerId),
  CONSTRAINT fk_order_discount FOREIGN KEY (discountCodeId) REFERENCES DiscountCode(discountCodeId),
  CONSTRAINT fk_order_ship_discount FOREIGN KEY (shipDiscountCodeId) REFERENCES DiscountCode(discountCodeId),
  CONSTRAINT ck_order_code    CHECK (orderCode REGEXP '^DH[A-Z0-9]{8}$'),
  CONSTRAINT ck_order_status  CHECK (orderStatus IN ('PENDING_PAYMENT','CONFIRMED','PACKING','COMPLETED',
                                     'CANCELLED','EXPIRED','RETURNED','RETURNED_TO_WAREHOUSE')),
  CONSTRAINT ck_order_pay     CHECK (paymentStatus IN ('UNPAID','PAID','COD_COLLECTED','FAILED','EXPIRED',
                                     'REFUND_PENDING','REFUNDED')),
  CONSTRAINT ck_order_ship    CHECK (shippingStatus IN ('NOT_CREATED','WAITING_PICKUP','DELIVERING','DELIVERED',
                                     'FAILED','RETURNING','RETURNED','CANCELLED','LOST','DAMAGED')),
  CONSTRAINT ck_order_method  CHECK (paymentMethod IN ('COD','SEPAY')),
  CONSTRAINT ck_order_fulfill CHECK (fulfillment IN ('SHIP','PICKUP')),
  CONSTRAINT ck_order_money   CHECK (subtotal >= 0 AND discountAmount >= 0 AND shippingFee >= 0
                                     AND totalAmount = subtotal - discountAmount + shippingFee
                                     AND totalAmount >= 0 AND shipDiscountAmount >= 0)
  -- Hạn mức COD (<= 2.000.000) là THAM SỐ cấu hình nên kiểm tra ở tầng ứng dụng, không CHECK cứng ở DB.
) ENGINE=InnoDB;

CREATE TABLE OrderItem (
  orderItemId CHAR(36)      NOT NULL,
  orderId     CHAR(36)      NOT NULL,
  editionId   CHAR(36)      NOT NULL,
  quantity    INT           NOT NULL,
  unitPrice   DECIMAL(18,0) NOT NULL,
  costPrice   DECIMAL(18,2) NULL,                        -- chốt khi GHN lấy hàng (xuất kho)
  lineTotal   DECIMAL(18,0) NOT NULL,
  vatRate     DECIMAL(4,2)  NULL,
  discountAllocated DECIMAL(18,0) NOT NULL DEFAULT 0,   -- phần giảm giá (mã + điểm + khuyến mãi đơn) phân bổ cho dòng; tổng các dòng = Orders.discountAmount
  promotionId CHAR(36)      NULL,                        -- chiến dịch KM đã áp giá cho dòng này (đếm hạn mức flash sale)
  giftRuleId  CHAR(36)      NULL,                        -- dòng quà tặng kèm (đơn giá 0)
  PRIMARY KEY (orderItemId),
  UNIQUE KEY uq_orderitem (orderId, editionId),
  KEY ix_orderitem_edition (editionId),
  KEY ix_orderitem_promo (promotionId),
  KEY ix_orderitem_gift (giftRuleId),
  CONSTRAINT fk_oi_order   FOREIGN KEY (orderId)   REFERENCES Orders(orderId),
  CONSTRAINT fk_oi_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT ck_oi_vat CHECK (vatRate IS NULL OR (vatRate >= 0 AND vatRate < 100)),
  CONSTRAINT ck_oi CHECK (quantity BETWEEN 1 AND 100000 AND unitPrice >= 0 AND lineTotal = unitPrice * quantity AND discountAllocated BETWEEN 0 AND lineTotal),
  CONSTRAINT ck_oi_cost CHECK (costPrice >= 0)
) ENGINE=InnoDB;

CREATE TABLE DiscountCodeUsage (                         -- đếm lượt mỗi khách + trả lượt đúng một lần
  usageId        CHAR(36) NOT NULL,
  discountCodeId CHAR(36) NOT NULL,
  customerId     CHAR(36) NOT NULL,
  orderId        CHAR(36) NOT NULL,
  usedAt         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  returnedAt     DATETIME NULL,
  phone          VARCHAR(15) NULL,                        -- SĐT nhận hàng lúc dùng mã
  PRIMARY KEY (usageId),
  UNIQUE KEY uq_dcu_order_code (orderId, discountCodeId), -- mỗi đơn tối đa một mã giảm + một mã freeship
  KEY ix_dcu_code_customer (discountCodeId, customerId),
  KEY ix_dcu_code_phone (discountCodeId, phone),
  CONSTRAINT fk_dcu_code     FOREIGN KEY (discountCodeId) REFERENCES DiscountCode(discountCodeId),
  CONSTRAINT fk_dcu_customer FOREIGN KEY (customerId)     REFERENCES Customer(customerId),
  CONSTRAINT fk_dcu_order    FOREIGN KEY (orderId)        REFERENCES Orders(orderId)
) ENGINE=InnoDB;

CREATE TABLE ReturnRequest (
  returnId      CHAR(36)     NOT NULL,
  orderId       CHAR(36)     NOT NULL,
  customerId    CHAR(36)     NOT NULL,
  reason        VARCHAR(50)  NOT NULL,
  status        VARCHAR(30)  NOT NULL DEFAULT 'PENDING',
  imageUrls     JSON         NULL,                       -- 1–5 ảnh
  inspectedBy   CHAR(36)     NULL,
  inspectedAt   DATETIME     NULL,
  inspectionNote VARCHAR(500) NULL,
  shipBackDueAt DATETIME     NULL,                       -- hạn khách gửi hàng (7 ngày)
  resolution    VARCHAR(10)  NOT NULL DEFAULT 'REFUND',   -- REFUND hoàn tiền | EXCHANGE gửi lại cuốn đúng
  exchangeOrderId CHAR(36)   NULL,                       -- đơn 0đ gửi sách thay thế (khi nhận hàng với EXCHANGE)
  createdAt     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  activeOrderId CHAR(36) GENERATED ALWAYS AS (IF(status = 'REJECTED', NULL, orderId)) STORED,
  PRIMARY KEY (returnId),
  UNIQUE KEY uq_return_active_order (activeOrderId),     -- mỗi đơn một yêu cầu đang hiệu lực (bị từ chối thì được gửi lại)
  KEY ix_return_order (orderId),
  KEY ix_return_customer (customerId, createdAt),
  KEY ix_return_status (status),
  CONSTRAINT fk_rr_order     FOREIGN KEY (orderId)     REFERENCES Orders(orderId),
  CONSTRAINT fk_rr_customer  FOREIGN KEY (customerId)  REFERENCES Customer(customerId),
  CONSTRAINT fk_rr_inspector FOREIGN KEY (inspectedBy) REFERENCES Staff(staffId),
  CONSTRAINT fk_rr_exchange  FOREIGN KEY (exchangeOrderId) REFERENCES Orders(orderId),
  CONSTRAINT ck_rr_resolution CHECK (resolution IN ('REFUND','EXCHANGE')),
  CONSTRAINT ck_rr_reason CHECK (reason IN ('DEFECT','WRONG_ITEM','DAMAGED_IN_TRANSIT','MISSING_ITEM','CHANGED_MIND')),
  CONSTRAINT ck_rr_status CHECK (status IN ('PENDING','APPROVED','REJECTED','COMPLETED','EXPIRED')),
  CONSTRAINT ck_rr_images CHECK (imageUrls IS NULL OR JSON_LENGTH(imageUrls) BETWEEN 1 AND 5)
) ENGINE=InnoDB;

CREATE TABLE ReturnItem (                                 -- dòng hàng khách trả trong một yêu cầu đổi trả
  returnId    CHAR(36) NOT NULL,
  orderItemId CHAR(36) NOT NULL,
  quantity    INT      NOT NULL,
  PRIMARY KEY (returnId, orderItemId),
  CONSTRAINT fk_ri_return FOREIGN KEY (returnId)    REFERENCES ReturnRequest(returnId),
  CONSTRAINT fk_ri_item   FOREIGN KEY (orderItemId) REFERENCES OrderItem(orderItemId),
  CONSTRAINT ck_ri_qty CHECK (quantity BETWEEN 1 AND 100000)
) ENGINE=InnoDB;

CREATE TABLE CodRemittance (                              -- đợt GHN chuyển tiền COD về shop (theo bảng đối soát của GHN)
  remitId        CHAR(36)      NOT NULL,
  refCode        VARCHAR(50)   NOT NULL,                  -- mã phiên đối soát / mã chuyển khoản của GHN
  receivedAt     DATE          NOT NULL,
  codTotal       DECIMAL(18,0) NOT NULL,                  -- tổng COD của các vận đơn trong đợt
  feeAmount      DECIMAL(18,0) NOT NULL DEFAULT 0,        -- phí GHN trừ vào tiền COD
  amount         DECIMAL(18,0) NOT NULL,                  -- thực nhận
  shipmentCount  INT           NOT NULL,
  note           VARCHAR(255)  NULL,
  createdBy      CHAR(36)      NULL,
  createdAt      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (remitId),
  UNIQUE KEY uq_codremit_ref (refCode),
  CONSTRAINT fk_codremit_by FOREIGN KEY (createdBy) REFERENCES Account(accountId),
  CONSTRAINT ck_codremit CHECK (codTotal >= 0 AND feeAmount >= 0 AND amount >= 0 AND shipmentCount > 0)  -- amount có thể lệch codTotal - feeAmount khi GHN chuyển thiếu/thừa: lệch được ghi thành ngoại lệ GHN_RECONCILE_COD
) ENGINE=InnoDB;

CREATE TABLE Shipment (
  shipmentId      CHAR(36)      NOT NULL,
  orderId         CHAR(36)      NOT NULL,
  ghnOrderCode    VARCHAR(50)   NULL,
  direction       VARCHAR(15)   NOT NULL,                -- FORWARD giao khách | RETURN GHN hoàn về shop | RETURN_PICKUP GHN lấy sách đổi trả từ khách về shop
  status          VARCHAR(30)   NOT NULL,
  codAmount       DECIMAL(18,0) NOT NULL DEFAULT 0,
  shippingFee     DECIMAL(18,0) NULL,                    -- phí thực tế GHN (đối soát)
  returnFee       DECIMAL(18,0) NULL,                    -- phí hoàn GHN tính cho shop (ước tính theo GHN_RETURN_FEE_PCT, ghi đè bằng phí thật từ GHN)
  pickedUpAt      DATETIME      NULL,                    -- GHN lấy hàng => xuất kho
  lastGhnStatus   VARCHAR(50)   NULL,                    -- trạng thái thô của GHN
  lastGhnEventAt  DATETIME      NULL,                    -- chống thông báo trễ/sai thứ tự làm lùi trạng thái
  lastSyncAt      DATETIME      NULL,
  codRemitId      CHAR(36)      NULL,                    -- đợt GHN đã chuyển tiền COD của vận đơn này
  createdAt       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (shipmentId),
  UNIQUE KEY uq_ship_ghn (ghnOrderCode),
  UNIQUE KEY uq_ship_order_dir (orderId, direction),     -- mỗi đơn một vận đơn mỗi chiều => không trùng
  KEY ix_ship_status (status, lastSyncAt),
  KEY ix_ship_cod (status, direction, codRemitId),
  CONSTRAINT fk_ship_order  FOREIGN KEY (orderId)         REFERENCES Orders(orderId),
  CONSTRAINT fk_ship_remit  FOREIGN KEY (codRemitId)      REFERENCES CodRemittance(remitId),
  CONSTRAINT ck_ship_dir    CHECK (direction IN ('FORWARD','RETURN','RETURN_PICKUP')),
  CONSTRAINT ck_ship_status CHECK (status IN ('CREATED','WAITING_PICKUP','DELIVERING','DELIVERED','FAILED',
                                     'RETURNING','RETURNED','CANCELLED','LOST','DAMAGED','PICKUP_FAILED')),
  CONSTRAINT ck_ship_cod    CHECK (codAmount >= 0)
) ENGINE=InnoDB;

CREATE TABLE ShipmentEvent (                             -- dòng thời gian vận chuyển: mỗi mốc GHN báo (webhook / đồng bộ), chỉ ghi thêm
  eventId      CHAR(36)    NOT NULL,
  shipmentId   CHAR(36)    NOT NULL,
  ghnStatus    VARCHAR(50) NOT NULL,
  status       VARCHAR(30) NOT NULL,
  occurredAt   DATETIME    NOT NULL,
  createdAt    DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (eventId),
  UNIQUE KEY uq_shipevt (shipmentId, ghnStatus, occurredAt),
  KEY ix_shipevt_time (shipmentId, occurredAt),
  CONSTRAINT fk_shipevt_ship FOREIGN KEY (shipmentId) REFERENCES Shipment(shipmentId) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE PaymentTransaction (
  transactionId   CHAR(36)      NOT NULL,
  orderId         CHAR(36)      NULL,                    -- NULL = giao dịch SePay chưa xác định chủ
  provider        VARCHAR(20)   NOT NULL,
  providerTxnId   VARCHAR(100)  NULL,
  amount          DECIMAL(18,0) NOT NULL,
  status          VARCHAR(30)   NOT NULL,
  refundStatus    VARCHAR(30)   NULL,
  transferContent VARCHAR(255)  NULL,                    -- nội dung chuyển khoản SePay
  bankTxnAt       DATETIME      NULL,                    -- thời điểm giao dịch ngân hàng (xét ân hạn 5 phút)
  rawPayload      JSON          NULL,                    -- payload webhook gốc
  createdAt       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transactionId),
  UNIQUE KEY uq_pt_provider_txn (provider, providerTxnId),   -- mỗi giao dịch xử lý đúng một lần
  KEY ix_pt_order (orderId),
  KEY ix_pt_created (createdAt),
  CONSTRAINT fk_pt_order FOREIGN KEY (orderId) REFERENCES Orders(orderId),
  CONSTRAINT ck_pt_provider CHECK (provider IN ('SEPAY','COD')),
  CONSTRAINT ck_pt_amount   CHECK (amount > 0),
  CONSTRAINT ck_pt_status   CHECK (status IN ('SUCCESS','FAILED','PENDING','REFUND_PENDING','REFUNDED'))
) ENGINE=InnoDB;

CREATE TABLE Refund (                                    -- khoản hoàn tiền (admin chuyển khoản tay rồi đánh dấu REFUNDED; AWAITING_TRANSFER = chờ chuyển khoản)
  refundId           CHAR(36)      NOT NULL,
  refundCode         VARCHAR(20)   NOT NULL,             -- đưa vào nội dung chuyển khoản
  orderId            CHAR(36)      NULL,
  transactionId      CHAR(36)      NULL,
  returnId           CHAR(36)      NULL,
  customerId         CHAR(36)      NULL,
  source             VARCHAR(30)   NOT NULL,
  method             VARCHAR(20)   NOT NULL,             -- hiện chỉ BANK_TRANSFER (chưa có ví nội bộ)
  amount             DECIMAL(18,0) NOT NULL,
  status             VARCHAR(30)   NOT NULL,
  bankName           VARCHAR(100)  NULL,
  accountNumberEnc   VARBINARY(512) NULL,                -- mã hóa, che khi hiển thị
  accountHolderName  VARCHAR(100)  NULL,
  transferredBy      CHAR(36)      NULL,
  transferredAt      DATETIME      NULL,
  bankTxnRef         VARCHAR(100)  NULL,                 -- mã giao dịch ngân hàng
  createdAt          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completedAt        DATETIME      NULL,
  PRIMARY KEY (refundId),
  UNIQUE KEY uq_refund_code (refundCode),
  KEY ix_refund_status (status, createdAt),
  KEY ix_refund_order (orderId),
  CONSTRAINT fk_rf_order    FOREIGN KEY (orderId)       REFERENCES Orders(orderId),
  CONSTRAINT fk_rf_txn      FOREIGN KEY (transactionId) REFERENCES PaymentTransaction(transactionId),
  CONSTRAINT fk_rf_return   FOREIGN KEY (returnId)      REFERENCES ReturnRequest(returnId),
  CONSTRAINT fk_rf_customer FOREIGN KEY (customerId)    REFERENCES Customer(customerId),
  CONSTRAINT fk_rf_payer    FOREIGN KEY (transferredBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_rf_amount CHECK (amount > 0),
  CONSTRAINT ck_rf_source CHECK (source IN ('CANCEL','RETURNED_TO_WAREHOUSE','RETURN','LATE_PAYMENT',
                                 'OVERPAID','UNDERPAID','DUPLICATE','STOCK_SHORTAGE',
                                 'UNKNOWN_TXN','RETURN_SHIPBACK')),
  CONSTRAINT ck_rf_method CHECK (method IN ('BANK_TRANSFER')),
  CONSTRAINT ck_rf_status CHECK (status IN ('AWAITING_TRANSFER','REFUNDED')),
  CONSTRAINT ck_rf_done   CHECK (status <> 'REFUNDED' OR (transferredAt IS NOT NULL AND completedAt IS NOT NULL))
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 9. ĐÁNH GIÁ
-- ---------------------------------------------------------------------
CREATE TABLE Review (
  reviewId   CHAR(36)      NOT NULL,
  editionId  CHAR(36)      NOT NULL,
  workId     CHAR(36)      NOT NULL,
  customerId CHAR(36)      NOT NULL,
  orderId    CHAR(36)      NOT NULL,
  rating     TINYINT       NOT NULL,
  comment    VARCHAR(1000) NULL,
  status     VARCHAR(20)   NOT NULL DEFAULT 'VISIBLE',
  hiddenBy   VARCHAR(20)   NULL,                         -- AUTO / ADMIN
  createdAt  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reviewId),
  UNIQUE KEY uq_review (customerId, workId),
  KEY ix_review_edition (editionId, status),
  KEY ix_review_work (workId, status),
  CONSTRAINT fk_rv_edition  FOREIGN KEY (editionId)  REFERENCES Edition(editionId),
  CONSTRAINT fk_rv_work     FOREIGN KEY (workId)     REFERENCES Work(workId),
  CONSTRAINT fk_rv_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId),
  CONSTRAINT fk_rv_order    FOREIGN KEY (orderId)    REFERENCES Orders(orderId),
  CONSTRAINT ck_rv_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT ck_rv_status CHECK (status IN ('VISIBLE','HIDDEN'))
) ENGINE=InnoDB;

CREATE TABLE ReviewReport (                              -- báo cáo đánh giá (>=3 tài khoản khác nhau => tự ẩn)
  reviewId   CHAR(36)     NOT NULL,
  reporterId CHAR(36)     NOT NULL,
  reason     VARCHAR(255) NULL,
  createdAt  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reviewId, reporterId),
  CONSTRAINT fk_rrp_review   FOREIGN KEY (reviewId)   REFERENCES Review(reviewId),
  CONSTRAINT fk_rrp_reporter FOREIGN KEY (reporterId) REFERENCES Customer(customerId)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 9b. NỘI DUNG: TRANG CHÍNH SÁCH / FAQ, BANNER, THÔNG TIN NGƯỜI BÁN
-- ---------------------------------------------------------------------
CREATE TABLE ContentPage (
  pageId      CHAR(36)     NOT NULL,
  slug        VARCHAR(80)  NOT NULL,
  title       VARCHAR(200) NOT NULL,
  kind        VARCHAR(20)  NOT NULL DEFAULT 'INFO',
  body        MEDIUMTEXT   NOT NULL,
  sortOrder   INT          NOT NULL DEFAULT 0,
  isPublished TINYINT(1)   NOT NULL DEFAULT 0,
  createdAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (pageId),
  UNIQUE KEY uq_page_slug (slug),
  KEY ix_page_list (isPublished, kind, sortOrder),
  CONSTRAINT ck_page_kind CHECK (kind IN ('POLICY','FAQ','INFO'))
) ENGINE=InnoDB;

CREATE TABLE Banner (
  bannerId  CHAR(36)     NOT NULL,
  title     VARCHAR(150) NOT NULL,
  imageUrl  VARCHAR(500) NOT NULL,
  linkUrl   VARCHAR(500) NULL,
  position  VARCHAR(20)  NOT NULL DEFAULT 'HOME_HERO',
  sortOrder INT          NOT NULL DEFAULT 0,
  startAt   DATETIME     NULL,
  endAt     DATETIME     NULL,
  isActive  TINYINT(1)   NOT NULL DEFAULT 1,
  createdAt DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (bannerId),
  KEY ix_banner_live (isActive, position, sortOrder),
  CONSTRAINT ck_banner_position CHECK (position IN ('HOME_HERO','HOME_STRIP'))
) ENGINE=InnoDB;

CREATE TABLE ConsentLog (
  consentId  CHAR(36)    NOT NULL,
  accountId  CHAR(36)    NOT NULL,
  purpose    VARCHAR(30) NOT NULL,
  granted    TINYINT(1)  NOT NULL,
  version    VARCHAR(20) NULL,
  source     VARCHAR(20) NOT NULL,
  ip         VARCHAR(45) NULL,
  createdAt  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (consentId),
  KEY ix_consent_account (accountId, purpose, createdAt),
  CONSTRAINT ck_consent_purpose CHECK (purpose IN ('TERMS','MARKETING_EMAIL','MARKETING_SMS')),
  CONSTRAINT ck_consent_source CHECK (source IN ('REGISTER','CLAIM','PROFILE','UNSUBSCRIBE','NEWSLETTER')),
  CONSTRAINT fk_consent_account FOREIGN KEY (accountId) REFERENCES Account(accountId) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE Notification (                              -- thông báo trong app (chuông): danh sách, đánh dấu đã đọc; dedupeKey chống ghi trùng
  notificationId CHAR(36)     NOT NULL,
  accountId      CHAR(36)     NOT NULL,
  type           VARCHAR(30)  NOT NULL,
  title          VARCHAR(200) NOT NULL,
  body           VARCHAR(500) NOT NULL,
  refType        VARCHAR(20)  NULL,
  refId          CHAR(36)     NULL,
  dedupeKey      VARCHAR(120) NOT NULL,
  readAt         DATETIME     NULL,
  createdAt      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (notificationId),
  UNIQUE KEY uq_notif_dedupe (accountId, dedupeKey),
  KEY ix_notif_list (accountId, createdAt, notificationId),
  KEY ix_notif_unread (accountId, readAt),
  KEY ix_notif_created (createdAt),
  KEY ix_notif_read (readAt),
  CONSTRAINT fk_notif_account FOREIGN KEY (accountId) REFERENCES Account(accountId) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE SiteInfo (
  siteId                TINYINT      NOT NULL DEFAULT 1,
  sellerName            VARCHAR(200) NULL,
  taxCode               VARCHAR(20)  NULL,
  businessAddress       VARCHAR(300) NULL,
  phone                 VARCHAR(30)  NULL,
  email                 VARCHAR(100) NULL,
  businessLicense       VARCHAR(200) NULL,
  tradeNoticeUrl        VARCHAR(500) NULL,
  complaintEmail        VARCHAR(100) NULL,
  complaintPhone        VARCHAR(30)  NULL,
  complaintResponseDays TINYINT      NOT NULL DEFAULT 7,
  updatedAt             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (siteId),
  CONSTRAINT ck_site_single CHECK (siteId = 1),
  CONSTRAINT ck_site_days CHECK (complaintResponseDays BETWEEN 1 AND 60)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 10. HỆ THỐNG: THAM SỐ, LỊCH SỬ, NGOẠI LỆ, THÔNG BÁO, TÍCH HỢP
-- ---------------------------------------------------------------------
CREATE TABLE SystemParameter (
  paramKey    VARCHAR(50)  NOT NULL,
  paramValue  VARCHAR(255) NOT NULL,
  description VARCHAR(255) NULL,
  updatedBy   CHAR(36)     NULL,
  updatedAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (paramKey),
  CONSTRAINT fk_sp_staff FOREIGN KEY (updatedBy) REFERENCES Staff(staffId)
) ENGINE=InnoDB;

-- Không xóa; khi quá lớn thì chia partition theo tháng hoặc chuyển bản cũ sang kho lưu trữ lạnh
CREATE TABLE AuditLog (
  logId      CHAR(36)     NOT NULL,
  actorId    CHAR(36)     NULL,                          -- NULL = hệ thống
  action     VARCHAR(50)  NOT NULL,
  entityType VARCHAR(50)  NOT NULL,
  entityId   CHAR(36)     NULL,
  oldValue   JSON         NULL,
  newValue   JSON         NULL,
  reason     VARCHAR(255) NULL,
  createdAt  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (logId),
  KEY ix_audit_entity (entityType, entityId, createdAt),
  KEY ix_audit_actor (actorId, createdAt),
  KEY ix_audit_time (createdAt, logId),                -- keyset nhật ký
  CONSTRAINT fk_audit_actor FOREIGN KEY (actorId) REFERENCES Account(accountId)
) ENGINE=InnoDB;

CREATE TABLE ExceptionItem (                             -- danh sách ngoại lệ
  exceptionId  CHAR(36)     NOT NULL,
  type         VARCHAR(40)  NOT NULL,
  refType      VARCHAR(30)  NULL,
  refId        CHAR(36)     NULL,
  status       VARCHAR(20)  NOT NULL DEFAULT 'OPEN',
  assignedTo   CHAR(36)     NULL,                        -- người đang mở xử lý (tránh sửa chồng)
  detail       VARCHAR(500) NULL,
  level        SMALLINT     NULL,                         -- mức leo thang (số ngày/đơn vị theo loại ngoại lệ); một mức một lần
  notes        TEXT         NULL,                         -- nhật ký liên hệ/kết quả do admin ghi, nối thêm
  dueAt        DATETIME     NOT NULL,                     -- hạn xử lý 3 ngày
  autoCloseAt  DATETIME     NOT NULL,                     -- quá 30 ngày áp dụng xử lý mặc định
  resolution   VARCHAR(500) NULL,
  resolvedBy   CHAR(36)     NULL,
  resolvedAt   DATETIME     NULL,
  createdAt    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (exceptionId),
  KEY ix_exc_status (status, dueAt),
  KEY ix_exc_ref (refType, refId),
  UNIQUE KEY ux_exc_level (type, refId, level),
  CONSTRAINT fk_exc_assignee FOREIGN KEY (assignedTo) REFERENCES Staff(staffId),
  CONSTRAINT fk_exc_resolver FOREIGN KEY (resolvedBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_exc_type CHECK (type IN ('UNKNOWN_SEPAY_TXN','REFUND_PAYOUT_FAILED',
      'RETURN_MISMATCH','GHN_CLAIM_FAILED','GHN_RECONCILE_COD','GHN_RECONCILE_FEE','GHN_LOST','GHN_CANCELLED','RECONCILE_MISMATCH','GUEST_PHONE_CONFLICT','RETURN_AWAITING_RECEIPT','EDITION_RECALLED','RETURN_PICKUP_FAILED','TICKET_OVERDUE')),
  CONSTRAINT ck_exc_status CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED','AUTO_RESOLVED'))
) ENGINE=InnoDB;

CREATE TABLE SupportTicket (
  ticketId   CHAR(36)      NOT NULL,
  customerId CHAR(36)      NULL,
  orderId    CHAR(36)      NULL,
  orderCode  VARCHAR(20)   NULL,
  name       VARCHAR(100)  NOT NULL,
  email      VARCHAR(100)  NOT NULL,
  phone      VARCHAR(20)   NULL,
  category   VARCHAR(20)   NOT NULL,
  message    VARCHAR(2000) NOT NULL,
  status     VARCHAR(12)   NOT NULL DEFAULT 'OPEN',
  assigneeId CHAR(36)      NULL,
  reply      VARCHAR(2000) NULL,
  repliedBy  CHAR(36)      NULL,
  createdAt  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dueAt      DATETIME      NULL,                         -- hạn phản hồi = createdAt + SiteInfo.complaintResponseDays; NULL với yêu cầu cũ
  closedAt   DATETIME      NULL,
  PRIMARY KEY (ticketId),
  KEY ix_ticket_status (status, createdAt),
  KEY ix_ticket_due (status, dueAt),
  KEY ix_ticket_assignee (assigneeId, status),
  KEY ix_ticket_customer (customerId, createdAt),
  CONSTRAINT fk_ticket_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId),
  CONSTRAINT fk_ticket_order    FOREIGN KEY (orderId)    REFERENCES Orders(orderId),
  CONSTRAINT ck_ticket_cat      CHECK (category IN ('ORDER','RETURN','PAYMENT','OTHER')),
  CONSTRAINT ck_ticket_status   CHECK (status IN ('OPEN','IN_PROGRESS','CLOSED'))
) ENGINE=InnoDB;

CREATE TABLE Follow (                                    -- theo dõi tác giả / bộ sách để nhận email khi có ấn bản mới
  followId       CHAR(36)    NOT NULL,
  customerId     CHAR(36)    NOT NULL,
  targetType     VARCHAR(10) NOT NULL,
  targetId       CHAR(36)    NOT NULL,
  createdAt      DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lastNotifiedAt DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (followId),
  UNIQUE KEY uq_follow (customerId, targetType, targetId),
  KEY ix_follow_target (targetType, targetId),
  CONSTRAINT fk_follow_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId) ON DELETE CASCADE,
  CONSTRAINT ck_follow_type CHECK (targetType IN ('AUTHOR','SERIES'))
) ENGINE=InnoDB;

CREATE TABLE Quotation (                                 -- báo giá khách sỉ/tổ chức: giá chốt theo từng dòng, có hạn hiệu lực
  quotationId CHAR(36)      NOT NULL,
  quoteCode   VARCHAR(30)   NOT NULL,
  customerId  CHAR(36)      NULL,
  buyerName   VARCHAR(150)  NOT NULL,
  buyerEmail  VARCHAR(100)  NULL,
  taxCode     VARCHAR(20)   NULL,
  status      VARCHAR(12)   NOT NULL DEFAULT 'DRAFT',
  validUntil  DATE          NOT NULL,
  note        VARCHAR(500)  NULL,
  subtotal    DECIMAL(18,0) NOT NULL DEFAULT 0,
  createdBy   CHAR(36)      NOT NULL,
  createdAt   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sentAt      DATETIME      NULL,
  decidedAt   DATETIME      NULL,
  convertedSaleId CHAR(36)  NULL,
  PRIMARY KEY (quotationId),
  UNIQUE KEY uq_quote_code (quoteCode),
  UNIQUE KEY uq_quote_sale (convertedSaleId),
  KEY ix_quote_status (status, createdAt),
  KEY ix_quote_customer (customerId),
  CONSTRAINT fk_quote_customer FOREIGN KEY (customerId) REFERENCES Customer(customerId),
  CONSTRAINT fk_quote_sale FOREIGN KEY (convertedSaleId) REFERENCES PosSale(saleId),
  CONSTRAINT ck_quote_status CHECK (status IN ('DRAFT','SENT','ACCEPTED','REJECTED','CANCELLED')),
  CONSTRAINT ck_quote_tax    CHECK (taxCode IS NULL OR taxCode REGEXP '^([0-9]{10}(-[0-9]{3})?|[0-9]{12})$')
) ENGINE=InnoDB;

CREATE TABLE QuotationLine (
  lineId      CHAR(36)      NOT NULL,
  quotationId CHAR(36)      NOT NULL,
  editionId   CHAR(36)      NOT NULL,
  quantity    INT           NOT NULL,
  listPrice   DECIMAL(18,0) NOT NULL,
  unitPrice   DECIMAL(18,0) NOT NULL,
  lineTotal   DECIMAL(18,0) NOT NULL,
  PRIMARY KEY (lineId),
  UNIQUE KEY uq_quoteline (quotationId, editionId),
  CONSTRAINT fk_ql_quote   FOREIGN KEY (quotationId) REFERENCES Quotation(quotationId) ON DELETE CASCADE,
  CONSTRAINT fk_ql_edition FOREIGN KEY (editionId)   REFERENCES Edition(editionId),
  CONSTRAINT ck_ql CHECK (quantity > 0 AND unitPrice >= 0 AND lineTotal = unitPrice * quantity)
) ENGINE=InnoDB;

CREATE TABLE TicketMessage (                             -- tin nhắn sau yêu cầu đầu tiên (SupportTicket.message)
  messageId  CHAR(36)      NOT NULL,
  ticketId   CHAR(36)      NOT NULL,
  authorType VARCHAR(10)   NOT NULL,
  authorId   CHAR(36)      NULL,
  body       VARCHAR(2000) NOT NULL,
  createdAt  DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (messageId),
  KEY ix_tm_ticket (ticketId, createdAt),
  CONSTRAINT fk_tm_ticket FOREIGN KEY (ticketId) REFERENCES SupportTicket(ticketId) ON DELETE CASCADE,
  CONSTRAINT ck_tm_author CHECK (authorType IN ('CUSTOMER','STAFF'))
) ENGINE=InnoDB;

CREATE TABLE ReplyTemplate (                             -- mẫu trả lời nhanh cho CSKH
  templateId CHAR(36)      NOT NULL,
  title      VARCHAR(100)  NOT NULL,
  body       VARCHAR(2000) NOT NULL,
  createdAt  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (templateId),
  UNIQUE KEY uq_rt_title (title)
) ENGINE=InnoDB;

CREATE TABLE EmailOutbox (                               -- hàng đợi email: gửi sau commit, retry 1/5/15 phút, không gửi trùng
  emailId     CHAR(36)     NOT NULL,
  dedupeKey   VARCHAR(120) NOT NULL,
  toEmail     VARCHAR(100) NOT NULL,
  subject     VARCHAR(255) NOT NULL,
  body        MEDIUMTEXT   NOT NULL,
  status      VARCHAR(20)  NOT NULL DEFAULT 'PENDING',
  attempts    INT          NOT NULL DEFAULT 0,
  nextAttemptAt DATETIME   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lastError   VARCHAR(500) NULL,
  sentAt      DATETIME     NULL,
  createdAt   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (emailId),
  UNIQUE KEY uq_email_dedupe (dedupeKey),
  KEY ix_email_pending (status, nextAttemptAt),
  KEY ix_email_sent (status, sentAt),
  CONSTRAINT ck_email_status CHECK (status IN ('PENDING','SENT','FAILED','BOUNCED'))
) ENGINE=InnoDB;

CREATE TABLE IntegrationLog (                            -- nhật ký gọi GHN/SePay/HĐĐT
  logId        CHAR(36)    NOT NULL,
  provider     VARCHAR(20) NOT NULL,
  direction    VARCHAR(10) NOT NULL,                     -- OUT (ta gọi) / IN (webhook)
  endpoint     VARCHAR(255) NULL,
  requestBody  MEDIUMTEXT  NULL,
  responseBody MEDIUMTEXT  NULL,
  httpStatus   INT         NULL,
  success      BOOLEAN     NULL,
  referenceId  CHAR(36)    NULL,
  createdAt    DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (logId),
  KEY ix_il_provider (provider, createdAt),
  KEY ix_il_created (createdAt),
  KEY ix_il_ref (referenceId)
) ENGINE=InnoDB;

CREATE TABLE GuestOtp (                                    -- OTP tra cứu đơn của khách vãng lai (một lần dùng, hết hạn ngắn)
  otpId     CHAR(36)    NOT NULL,
  phone     VARCHAR(15) NOT NULL,                          -- E.164
  orderCode CHAR(10)    NOT NULL,
  orderId   CHAR(36)    NULL,                              -- NULL = không có đơn khớp (vẫn ghi để giới hạn số lần gửi, không lộ đơn có tồn tại)
  codeHash  CHAR(64)    NOT NULL,
  attempts  INT         NOT NULL DEFAULT 0,
  expiresAt DATETIME    NOT NULL,
  usedAt    DATETIME    NULL,
  createdAt DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (otpId),
  KEY ix_guestotp_phone (phone, createdAt),
  KEY ix_guestotp_expires (expiresAt)
) ENGINE=InnoDB;


-- ---------------------------------------------------------------------
-- 11. KHO: PHIẾU XUẤT, VỊ TRÍ, LÔ, KIỂM KÊ, MÃ SẢN PHẨM, HOÀN TIỀN NCC
-- ---------------------------------------------------------------------
CREATE TABLE StockIssue (
  issueId       CHAR(36)      NOT NULL,
  issueCode     VARCHAR(30)   NOT NULL,
  issueType     VARCHAR(20)   NOT NULL,
  reasonCode    VARCHAR(20)   NOT NULL,
  note          VARCHAR(255)  NULL,
  recipient     VARCHAR(150)  NULL,
  status        VARCHAR(20)   NOT NULL DEFAULT 'DRAFT',
  totalQuantity INT           NOT NULL DEFAULT 0,
  totalCost     DECIMAL(18,2) NOT NULL DEFAULT 0,
  createdBy     CHAR(36)      NOT NULL,
  confirmedBy   CHAR(36)      NULL,
  confirmedAt   DATETIME      NULL,
  createdAt     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (issueId),
  UNIQUE KEY uq_si_code (issueCode),
  KEY ix_si_type (issueType, createdAt),
  KEY ix_si_reason (reasonCode, createdAt),
  KEY ix_si_status (status, createdAt),
  CONSTRAINT fk_si_createdBy FOREIGN KEY (createdBy)   REFERENCES Staff(staffId),
  CONSTRAINT fk_si_confirmed FOREIGN KEY (confirmedBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_si_type   CHECK (issueType IN ('DISPOSAL','INTERNAL','GIFT','PROMO')),
  CONSTRAINT ck_si_reason CHECK (reasonCode IN ('DAMAGED','LOST','INTERNAL_USE','GIFT','PROMO_SAMPLE')),
  CONSTRAINT ck_si_status CHECK (status IN ('DRAFT','CONFIRMED','CANCELLED')),
  CONSTRAINT ck_si_qty CHECK (totalQuantity >= 0)
) ENGINE=InnoDB;

CREATE TABLE StockIssueDetail (
  detailId  CHAR(36)      NOT NULL,
  issueId   CHAR(36)      NOT NULL,
  editionId CHAR(36)      NOT NULL,
  quantity  INT           NOT NULL,
  unitCost  DECIMAL(18,2) NOT NULL DEFAULT 0,
  lineTotal DECIMAL(18,2) NOT NULL DEFAULT 0,
  locationId CHAR(36)     NULL,
  PRIMARY KEY (detailId),
  UNIQUE KEY uq_sid (issueId, editionId),
  KEY ix_sid_edition (editionId),
  CONSTRAINT fk_sid_issue   FOREIGN KEY (issueId)   REFERENCES StockIssue(issueId),
  CONSTRAINT fk_sid_edition FOREIGN KEY (editionId) REFERENCES Edition(editionId),
  CONSTRAINT fk_sid_loc     FOREIGN KEY (locationId) REFERENCES Location(locationId),
  CONSTRAINT ck_sid CHECK (quantity > 0 AND unitCost >= 0 AND lineTotal = quantity * unitCost)
) ENGINE=InnoDB;

CREATE TABLE Location (
  locationId  CHAR(36)    NOT NULL,
  code        VARCHAR(30) NOT NULL,
  zone        VARCHAR(80) NULL,
  shelf       VARCHAR(30) NULL,
  bin         VARCHAR(30) NULL,
  status      VARCHAR(10) NOT NULL DEFAULT 'ACTIVE',
  createdAt   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (locationId),
  UNIQUE KEY uq_loc_code (code),
  KEY ix_loc_zone (zone),
  CONSTRAINT ck_loc_status CHECK (status IN ('ACTIVE','INACTIVE'))
) ENGINE=InnoDB;

CREATE TABLE LocationStock (
  locationId CHAR(36) NOT NULL,
  editionId  CHAR(36) NOT NULL,
  qty        INT      NOT NULL,
  PRIMARY KEY (locationId, editionId),
  KEY ix_ls_edition (editionId),
  CONSTRAINT fk_ls_loc     FOREIGN KEY (locationId) REFERENCES Location(locationId),
  CONSTRAINT fk_ls_edition FOREIGN KEY (editionId)  REFERENCES Edition(editionId),
  CONSTRAINT ck_ls_qty CHECK (qty > 0)
) ENGINE=InnoDB;

CREATE TABLE LocationMove (
  moveId         CHAR(36)    NOT NULL,
  editionId      CHAR(36)    NOT NULL,
  moveType       VARCHAR(10) NOT NULL,
  fromLocationId CHAR(36)    NULL,
  toLocationId   CHAR(36)    NULL,
  quantity       INT         NOT NULL,
  referenceType  VARCHAR(30) NULL,
  referenceId    CHAR(36)    NULL,
  note           VARCHAR(255) NULL,
  performedBy    CHAR(36)    NULL,
  createdAt      DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (moveId),
  KEY ix_lm_edition (editionId, createdAt),
  KEY ix_lm_from (fromLocationId),
  KEY ix_lm_to (toLocationId),
  CONSTRAINT fk_lm_edition FOREIGN KEY (editionId)   REFERENCES Edition(editionId),
  CONSTRAINT fk_lm_staff   FOREIGN KEY (performedBy) REFERENCES Staff(staffId),
  CONSTRAINT ck_lm_type CHECK (moveType IN ('RECEIVE','PUTAWAY','TRANSFER','UNASSIGN','PICK')),
  CONSTRAINT ck_lm_qty  CHECK (quantity > 0)
) ENGINE=InnoDB;

CREATE TABLE StockLot (
  lotId        CHAR(36)      NOT NULL,
  editionId    CHAR(36)      NOT NULL,
  supplierId   CHAR(36)      NOT NULL,
  voucherId    CHAR(36)      NOT NULL,
  detailId     CHAR(36)      NOT NULL,
  lotCode      VARCHAR(40)   NOT NULL,
  receivedQty  INT           NOT NULL,
  qtyRemaining INT           NOT NULL,
  unitCost     DECIMAL(18,2) NOT NULL,
  receivedAt   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (lotId),
  UNIQUE KEY uq_lot_detail (detailId),
  KEY ix_lot_pick (editionId, receivedAt),
  KEY ix_lot_supplier (supplierId, receivedAt),
  KEY ix_lot_voucher (voucherId),
  KEY ix_lot_code (lotCode),
  CONSTRAINT fk_lot_edition  FOREIGN KEY (editionId)  REFERENCES Edition(editionId),
  CONSTRAINT fk_lot_supplier FOREIGN KEY (supplierId) REFERENCES Supplier(supplierId),
  CONSTRAINT fk_lot_voucher  FOREIGN KEY (voucherId)  REFERENCES ImportVoucher(voucherId),
  CONSTRAINT ck_lot_qty CHECK (receivedQty > 0 AND qtyRemaining >= 0 AND qtyRemaining <= receivedQty)
) ENGINE=InnoDB;

CREATE TABLE StockTake (
  stockTakeId   CHAR(36)      NOT NULL,
  stockTakeCode VARCHAR(30)   NOT NULL,
  note          VARCHAR(255)  NULL,
  status        VARCHAR(12)   NOT NULL DEFAULT 'COUNTING',
  snapshotAt    DATETIME      NOT NULL,
  varianceQty   INT           NOT NULL DEFAULT 0,
  varianceValue DECIMAL(18,2) NOT NULL DEFAULT 0,
  reviewNote    VARCHAR(255)  NULL,
  createdBy     CHAR(36)      NOT NULL,
  submittedBy   CHAR(36)      NULL,
  submittedAt   DATETIME      NULL,
  reviewedBy    CHAR(36)      NULL,
  reviewedAt    DATETIME      NULL,
  createdAt     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (stockTakeId),
  UNIQUE KEY uq_st_code (stockTakeCode),
  KEY ix_st_status (status, createdAt),
  CONSTRAINT fk_st_created   FOREIGN KEY (createdBy)   REFERENCES Staff(staffId),
  CONSTRAINT fk_st_submitted FOREIGN KEY (submittedBy) REFERENCES Staff(staffId),
  CONSTRAINT fk_st_reviewed  FOREIGN KEY (reviewedBy)  REFERENCES Staff(staffId),
  CONSTRAINT ck_st_status CHECK (status IN ('COUNTING','SUBMITTED','APPROVED','CANCELLED'))
) ENGINE=InnoDB;

CREATE TABLE StockTakeLine (
  lineId      CHAR(36)      NOT NULL,
  stockTakeId CHAR(36)      NOT NULL,
  editionId   CHAR(36)      NOT NULL,
  systemQty   INT           NOT NULL,
  countedQty  INT           NULL,
  countedAt   DATETIME(3)   NULL,
  countedBy   CHAR(36)      NULL,
  lineType    VARCHAR(10)   NOT NULL DEFAULT 'ADJUST',
  locationId  CHAR(36)      NULL,
  note        VARCHAR(255)  NULL,
  expectedQty INT           NULL,
  diffQty     INT           NULL,
  unitCost    DECIMAL(18,2) NULL,
  PRIMARY KEY (lineId),
  UNIQUE KEY uq_stl (stockTakeId, editionId),
  KEY ix_stl_edition (editionId),
  CONSTRAINT fk_stl_take     FOREIGN KEY (stockTakeId) REFERENCES StockTake(stockTakeId),
  CONSTRAINT fk_stl_edition  FOREIGN KEY (editionId)   REFERENCES Edition(editionId),
  CONSTRAINT fk_stl_counted  FOREIGN KEY (countedBy)   REFERENCES Staff(staffId),
  CONSTRAINT fk_stl_location FOREIGN KEY (locationId)  REFERENCES Location(locationId),
  CONSTRAINT ck_stl_qty  CHECK (countedQty IS NULL OR countedQty >= 0),
  CONSTRAINT ck_stl_type CHECK (lineType IN ('ADJUST','DAMAGE'))
) ENGINE=InnoDB;

CREATE TABLE SupplierRefund (
  refundId   CHAR(36)      NOT NULL,
  returnId   CHAR(36)      NOT NULL,
  supplierId CHAR(36)      NOT NULL,
  amount     DECIMAL(18,2) NOT NULL,
  receivedAt DATE          NOT NULL,
  note       VARCHAR(255)  NULL,
  createdBy  CHAR(36)      NOT NULL,
  createdAt  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (refundId),
  KEY ix_srf_return (returnId),
  KEY ix_srf_supplier (supplierId, receivedAt),
  CONSTRAINT fk_srf_return   FOREIGN KEY (returnId)   REFERENCES SupplierReturn(returnId),
  CONSTRAINT fk_srf_supplier FOREIGN KEY (supplierId) REFERENCES Supplier(supplierId),
  CONSTRAINT fk_srf_staff    FOREIGN KEY (createdBy)  REFERENCES Staff(staffId),
  CONSTRAINT ck_srf_amount   CHECK (amount > 0)
) ENGINE=InnoDB;

CREATE TABLE SkuSequence (
  id      TINYINT NOT NULL,
  nextVal INT     NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB;

INSERT INTO SkuSequence (id, nextVal) VALUES (1, 0);

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- 12. TRIGGER: bảng chỉ-ghi (nhật ký tồn kho, lịch sử thao tác) không được sửa/xóa
-- ---------------------------------------------------------------------
DELIMITER $$
CREATE TRIGGER trg_stockmovement_no_update BEFORE UPDATE ON StockMovement
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'StockMovement is append-only'; END$$
CREATE TRIGGER trg_stockmovement_no_delete BEFORE DELETE ON StockMovement
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'StockMovement is append-only'; END$$
CREATE TRIGGER trg_consent_no_update BEFORE UPDATE ON ConsentLog
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ConsentLog is append-only'; END$$
CREATE TRIGGER trg_consent_no_delete BEFORE DELETE ON ConsentLog
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ConsentLog is append-only'; END$$
CREATE TRIGGER trg_auditlog_no_update BEFORE UPDATE ON AuditLog
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AuditLog is append-only'; END$$
CREATE TRIGGER trg_auditlog_no_delete BEFORE DELETE ON AuditLog
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AuditLog is append-only'; END$$

-- Phiếu nhập đã xác nhận không được sửa nội dung dòng hàng
CREATE TRIGGER trg_ivd_lock_update BEFORE UPDATE ON ImportVoucherDetail
FOR EACH ROW BEGIN
  IF (SELECT status FROM ImportVoucher WHERE voucherId = OLD.voucherId) = 'CONFIRMED' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Confirmed import voucher is immutable';
  END IF;
END$$
CREATE TRIGGER trg_ivd_lock_delete BEFORE DELETE ON ImportVoucherDetail
FOR EACH ROW BEGIN
  IF (SELECT status FROM ImportVoucher WHERE voucherId = OLD.voucherId) = 'CONFIRMED' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Confirmed import voucher is immutable';
  END IF;
END$$

-- Giới hạn số địa chỉ (SystemParameter.MAX_ADDRESSES) kiểm ở BE (address.service, có khóa khách), không đặt trigger.
-- Kho: giảm tồn thì tự trừ vị trí và lô; mã SP tự sinh
CREATE PROCEDURE sp_trim_location_stock(IN p_edition CHAR(36), IN p_onhand INT)
BEGIN
  DECLARE v_excess INT DEFAULT 0;
  DECLARE v_loc CHAR(36);
  DECLARE v_qty INT;
  DECLARE v_take INT;
  DECLARE done INT DEFAULT 0;
  DECLARE cur CURSOR FOR SELECT locationId, qty FROM LocationStock WHERE editionId = p_edition ORDER BY qty, locationId;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = 1;
  SELECT COALESCE(SUM(qty), 0) - p_onhand INTO v_excess FROM LocationStock WHERE editionId = p_edition;
  IF v_excess > 0 THEN
    OPEN cur;
    trim: LOOP
      FETCH cur INTO v_loc, v_qty;
      IF done = 1 OR v_excess <= 0 THEN LEAVE trim; END IF;
      SET v_take = LEAST(v_qty, v_excess);
      IF v_take = v_qty THEN
        DELETE FROM LocationStock WHERE locationId = v_loc AND editionId = p_edition;
      ELSE
        UPDATE LocationStock SET qty = qty - v_take WHERE locationId = v_loc AND editionId = p_edition;
      END IF;
      INSERT INTO LocationMove (moveId, editionId, moveType, fromLocationId, quantity, note) VALUES (UUID(), p_edition, 'PICK', v_loc, v_take, 'AUTO');
      SET v_excess = v_excess - v_take;
    END LOOP;
    CLOSE cur;
  END IF;
END$$

CREATE TRIGGER trg_inventory_trim_locations AFTER UPDATE ON Inventory
FOR EACH ROW BEGIN
  IF NEW.qtyOnHand < OLD.qtyOnHand THEN CALL sp_trim_location_stock(NEW.editionId, NEW.qtyOnHand); END IF;
END$$

CREATE TRIGGER trg_locationmove_no_update BEFORE UPDATE ON LocationMove
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'LocationMove is append-only'; END$$
CREATE TRIGGER trg_locationmove_no_delete BEFORE DELETE ON LocationMove
FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'LocationMove is append-only'; END$$

CREATE PROCEDURE sp_trim_lots(IN p_edition CHAR(36), IN p_onhand INT)
BEGIN
  DECLARE v_excess INT DEFAULT 0;
  DECLARE v_lot CHAR(36);
  DECLARE v_qty INT;
  DECLARE v_take INT;
  DECLARE done INT DEFAULT 0;
  DECLARE cur CURSOR FOR SELECT lotId, qtyRemaining FROM StockLot WHERE editionId = p_edition AND qtyRemaining > 0
    ORDER BY receivedAt, lotId;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = 1;
  SELECT COALESCE(SUM(qtyRemaining), 0) - p_onhand INTO v_excess FROM StockLot WHERE editionId = p_edition;
  IF v_excess > 0 THEN
    OPEN cur;
    trim: LOOP
      FETCH cur INTO v_lot, v_qty;
      IF done = 1 OR v_excess <= 0 THEN LEAVE trim; END IF;
      SET v_take = LEAST(v_qty, v_excess);
      UPDATE StockLot SET qtyRemaining = qtyRemaining - v_take WHERE lotId = v_lot;
      SET v_excess = v_excess - v_take;
    END LOOP;
    CLOSE cur;
  END IF;
END$$

CREATE TRIGGER trg_inventory_trim_lots AFTER UPDATE ON Inventory
FOR EACH ROW FOLLOWS trg_inventory_trim_locations
BEGIN
  IF NEW.qtyOnHand < OLD.qtyOnHand THEN CALL sp_trim_lots(NEW.editionId, NEW.qtyOnHand); END IF;
END$$

CREATE TRIGGER trg_edition_sku BEFORE INSERT ON Edition
FOR EACH ROW BEGIN
  DECLARE v_next INT;
  IF NEW.sku IS NULL OR NEW.sku = '' THEN
    gen: LOOP
      UPDATE SkuSequence SET nextVal = nextVal + 1 WHERE id = 1;
      SELECT nextVal INTO v_next FROM SkuSequence WHERE id = 1;
      SET NEW.sku = CONCAT('SP', LPAD(v_next, 6, '0'));
      IF NOT EXISTS (SELECT 1 FROM Edition WHERE sku = NEW.sku) THEN LEAVE gen; END IF;
    END LOOP;
  END IF;
END$$
DELIMITER ;
