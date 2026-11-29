SET @pw = (SELECT passwordHash FROM Account WHERE email = 'admin@demo.vn');
INSERT IGNORE INTO Account (accountId, email, passwordHash, role, status, emailVerifiedAt, termsAcceptedAt) VALUES
('2d2fe7c4-6be2-5988-9710-9ca2e720ce4e','khach4@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW()),
('1bc07f8e-8de0-544f-a1ca-0be64bcac048','khach5@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW()),
('3666460c-7d40-5e42-906a-2ca83dbefe55','khach6@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW()),
('6cf22e23-374f-5405-9f5a-4e604217afc2','khach7@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW()),
('2a30e4bd-eae5-563f-beea-33cea78e927a','khach8@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW());
INSERT IGNORE INTO Customer (customerId, accountId, fullName) VALUES
('ab356db9-29e4-56d8-8e7c-d4d38fe04ca1','2d2fe7c4-6be2-5988-9710-9ca2e720ce4e','Nguyễn Minh Anh'),
('44e6f424-8ef2-5c01-8b11-b877ef302e3b','1bc07f8e-8de0-544f-a1ca-0be64bcac048','Trần Quốc Bảo'),
('1213ce18-cb18-5ebe-a52b-eb69fb2565be','3666460c-7d40-5e42-906a-2ca83dbefe55','Lê Thu Hà'),
('99e81e47-3928-521d-aa97-c9f6619c7ed9','6cf22e23-374f-5405-9f5a-4e604217afc2','Phạm Gia Huy'),
('650d96e1-dc42-5e85-8a60-3fea322cc08b','2a30e4bd-eae5-563f-beea-33cea78e927a','Võ Ngọc Lan');
INSERT IGNORE INTO Promotion (promotionId, name, scopeType, discountType, discountValue, startAt, endAt, maxQty, createdBy) VALUES
('4b70191b-bf26-5219-9601-ea40eefa4e71','Flash sale cuối tuần','EDITION','PERCENT',20,NOW() - INTERVAL 1 DAY,NOW() + INTERVAL 30 DAY,200,'bf5dfaa5-ced0-5306-870d-4d53a5f4a333'),
('4f4050d6-3bd7-5e4e-adf4-05d41cd03b8c','Tuần lễ sách thiếu nhi','CATEGORY','PERCENT',10,NOW() - INTERVAL 1 DAY,NOW() + INTERVAL 30 DAY,NULL,'bf5dfaa5-ced0-5306-870d-4d53a5f4a333');
INSERT IGNORE INTO PromotionTarget (promotionId, targetId) VALUES
('4b70191b-bf26-5219-9601-ea40eefa4e71','e35fb4cd-0e27-5eb4-a123-a38362dad299'),
('4b70191b-bf26-5219-9601-ea40eefa4e71','1d8f07cf-7bf7-5d7f-bfca-aae3faa15a2d'),
('4b70191b-bf26-5219-9601-ea40eefa4e71','6e4a6d6d-0017-5557-a9d7-a6a826649455'),
('4b70191b-bf26-5219-9601-ea40eefa4e71','77bfae1b-b21f-5f93-a404-4d56d9b85f43'),
('4b70191b-bf26-5219-9601-ea40eefa4e71','d57581df-29a0-5a2b-bc0c-abfdcebe607c'),
('4f4050d6-3bd7-5e4e-adf4-05d41cd03b8c','9954cb98-c4b3-53c7-93d7-d39b46893bfe');
INSERT IGNORE INTO DiscountCode (discountCodeId, code, type, value, minOrderValue, maxDiscount, totalUsageLimit, perCustomerLimit, startAt, endAt) VALUES
('d51db44e-2ac1-5fd6-80b3-4b1421b874ef','WELCOME10','PERCENT',10,100000,50000,NULL,1,NOW() - INTERVAL 1 DAY,NOW() + INTERVAL 365 DAY),
('7116960b-28cb-52e9-864b-a9227f8e8a30','GIAM30K','FIXED',30000,200000,NULL,NULL,NULL,NOW() - INTERVAL 1 DAY,NOW() + INTERVAL 365 DAY),
('627bb9d2-e571-5825-be43-778d6a7a5af8','BOOKORA50K','FIXED',50000,300000,NULL,100,NULL,NOW() - INTERVAL 1 DAY,NOW() + INTERVAL 365 DAY);
INSERT IGNORE INTO Bundle (bundleId, name, description, bundlePrice, createdBy) VALUES
('c3fc5ae1-c8c7-5d03-a9ff-05cf2f3e32da','Combo khởi đầu đọc sách','Mua cả bộ giá tốt hơn mua lẻ',258000,'bf5dfaa5-ced0-5306-870d-4d53a5f4a333'),
('f693a970-0f16-57d7-9f39-14ca30d564c5','Combo cặp đôi hay','Mua cả bộ giá tốt hơn mua lẻ',140000,'bf5dfaa5-ced0-5306-870d-4d53a5f4a333'),
('2ab6b911-b8c5-5151-aa38-685390ca6bcc','Combo cuối tuần thư giãn','Mua cả bộ giá tốt hơn mua lẻ',348000,'bf5dfaa5-ced0-5306-870d-4d53a5f4a333');
INSERT IGNORE INTO BundleItem (bundleId, editionId, quantity) VALUES
('c3fc5ae1-c8c7-5d03-a9ff-05cf2f3e32da','d2640a6d-a8ea-52d4-b181-b42e21f7cfdb',1),
('c3fc5ae1-c8c7-5d03-a9ff-05cf2f3e32da','e35fb4cd-0e27-5eb4-a123-a38362dad299',1),
('c3fc5ae1-c8c7-5d03-a9ff-05cf2f3e32da','026b0391-b520-5fc8-9163-caf9f876e8a3',1),
('f693a970-0f16-57d7-9f39-14ca30d564c5','1d8f07cf-7bf7-5d7f-bfca-aae3faa15a2d',1),
('f693a970-0f16-57d7-9f39-14ca30d564c5','a756a5b5-c89f-587f-8820-218cb0119a23',1),
('2ab6b911-b8c5-5151-aa38-685390ca6bcc','6e4a6d6d-0017-5557-a9d7-a6a826649455',1),
('2ab6b911-b8c5-5151-aa38-685390ca6bcc','77bfae1b-b21f-5f93-a404-4d56d9b85f43',1),
('2ab6b911-b8c5-5151-aa38-685390ca6bcc','d57581df-29a0-5a2b-bc0c-abfdcebe607c',1);
