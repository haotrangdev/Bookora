-- Dữ liệu mẫu (dev/demo): mật khẩu mọi tài khoản demo là Demo12345. Không nạp ở production.
SET @pw = '$2b$10$DrTBLWmiVGEAgVIGGGiFOeOUztV7nMZjNhQ3TytsySicPytG7mqDW';

INSERT IGNORE INTO Account (accountId, email, passwordHash, role, status, emailVerifiedAt, termsAcceptedAt) VALUES
('2efd86b0-f2c2-5b17-90c2-416e6bd07aa7','admin@demo.vn',@pw,'ADMIN','ACTIVE',NOW(),NULL),
('1dff73dd-0ea7-52f2-9238-cb5484f056f3','kho@demo.vn',@pw,'STAFF','ACTIVE',NOW(),NULL),
('9977a610-2bf4-5ccb-9ee4-882069754b15','khach1@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW()),
('4018fd8f-a6ca-53d1-8e84-5571faf0a1f4','khach2@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW()),
('8db290d7-c958-5657-89b8-904ff150a675','khach3@demo.vn',@pw,'CUSTOMER','ACTIVE',NOW(),NOW());
INSERT IGNORE INTO Staff (staffId, accountId, fullName, position) VALUES
('bf5dfaa5-ced0-5306-870d-4d53a5f4a333','2efd86b0-f2c2-5b17-90c2-416e6bd07aa7','Admin Demo','Quản trị viên'),
('bdf79aac-d918-5991-8a55-c70592a216ea','1dff73dd-0ea7-52f2-9238-cb5484f056f3','Nhân viên kho','Nhân viên kho');
INSERT IGNORE INTO Customer (customerId, accountId, fullName) VALUES
('0cb7b0ac-11a4-5bc8-83f3-8472a21685f0','9977a610-2bf4-5ccb-9ee4-882069754b15','Khách Demo 1'),
('285e4c7c-147a-58fc-bb04-20cbe9194e23','4018fd8f-a6ca-53d1-8e84-5571faf0a1f4','Khách Demo 2'),
('6e2164d5-fa1d-5c0e-9fdf-54cadf35ac56','8db290d7-c958-5657-89b8-904ff150a675','Khách Demo 3');

INSERT IGNORE INTO Publisher (publisherId, name) VALUES
('5ac66fb0-3c13-568a-bb23-b60699c176df','NXB Kim Đồng'),
('aa6840d9-013c-51b5-a21e-04748c87c512','NXB Trẻ'),
('7ebaea83-39ec-535a-b72a-3aab3c25eb8a','NXB Nhã Nam'),
('9bbb08d8-1520-5740-b2c1-a49dbbe55004','NXB Tổng hợp'),
('cc9dbe0c-b13d-5bea-894e-3816043adfa1','NXB Tri thức'),
('9d1dc723-b1b6-5f49-baee-4a5f13ccade0','NXB Prentice Hall'),
('46704a95-1d5b-5993-b887-51dd758c3325','NXB Thế giới'),
('fdd39376-5149-566d-940c-410a6d2b3179','NXB Văn học'),
('72ea7bd2-0fa8-53e3-bafb-5a265d02d1d9','NXB Demo');
INSERT IGNORE INTO Author (authorId, name) VALUES
('afb0f275-f77c-57f8-b7d2-a39b4f869d94','Tô Hoài'),
('9d171ff7-e82c-57a6-a332-8380499793c7','Nguyễn Nhật Ánh'),
('50637083-0e46-5718-88c1-f6fd18cf7589','Paulo Coelho'),
('c43ed3b4-fdf9-5c71-8144-c4c53242e17e','Dale Carnegie'),
('810b269f-d685-54f2-b2bf-3a86991b7ec3','Yuval Noah Harari'),
('368a60d8-038f-58b6-afe8-f352764c8e33','Robert C. Martin'),
('8cdfee9c-397e-5e8f-86a5-d1a5ffb24260','Stephen Hawking'),
('2cf7e0f6-8d3e-578a-a3e1-a8a64dd16488','James Clear'),
('48ee4e46-cd03-5e03-98ab-8061514c79c9','Nguyễn Du'),
('5d60787a-f408-57df-9def-66418b285017','Fujiko F. Fujio'),
('9a3a7234-9260-5aed-8020-3848884f12c5','Bookora');
INSERT IGNORE INTO Category (categoryId, name) VALUES
('9954cb98-c4b3-53c7-93d7-d39b46893bfe','Thiếu nhi'),
('d5051b79-2449-5c17-a1dc-caccf6e84c36','Văn học'),
('9c943378-89e5-5616-8588-2dda7dfc90e0','Kỹ năng'),
('e9cba63b-8956-57fe-911a-106b010365ef','Khoa học'),
('27c33320-2b26-514f-96b7-dfaca3ec18ed','Công nghệ');
INSERT IGNORE INTO Work (workId, title, slug, searchText) VALUES
('6f51a662-0988-579f-a73b-359a0b8553f4','Dế Mèn phiêu lưu ký','de-men-phieu-luu-ky','de men phieu luu ky to hoai'),
('c0ccce39-81d7-5618-bcfc-c518305dbc38','Tôi thấy hoa vàng trên cỏ xanh','toi-thay-hoa-vang-tren-co-xanh','toi thay hoa vang tren co xanh nguyen nhat anh'),
('0bd032fe-b07b-5a5a-afb3-b59a33d0f237','Mắt biếc','mat-biec','mat biec nguyen nhat anh'),
('9b714f39-bd6a-5d3c-9489-2609cdb2fb21','Nhà giả kim','nha-gia-kim','nha gia kim paulo coelho'),
('1f08aac4-ad8f-5579-9a9d-3904b4ed1a4a','Đắc nhân tâm','dac-nhan-tam','dac nhan tam dale carnegie'),
('6c80f139-01be-5ca8-a4b6-e90e35351697','Sapiens: Lược sử loài người','sapiens-luoc-su-loai-nguoi','sapiens: luoc su loai nguoi yuval noah harari'),
('b1f5c6bd-af15-54ba-8b2e-e02623b4d3e6','Clean Code','clean-code','clean code robert c. martin'),
('c288ef4c-388c-5904-b0b6-a159d8a1df4a','Lược sử thời gian','luoc-su-thoi-gian','luoc su thoi gian stephen hawking'),
('56579d28-da96-5998-be5f-dbf084e88a8f','Cho tôi xin một vé đi tuổi thơ','cho-toi-xin-mot-ve-di-tuoi-tho','cho toi xin mot ve di tuoi tho nguyen nhat anh'),
('a67435c3-c211-54b1-80b8-1dace8926570','Atomic Habits','atomic-habits','atomic habits james clear'),
('0fc0c80a-7cf4-5ba8-a69f-cfa2c8d13673','Truyện Kiều','truyen-kieu','truyen kieu nguyen du'),
('6b3137aa-63cb-5956-88e2-b3a1415a4783','Doraemon tập 1','doraemon-tap-1','doraemon tap 1 fujiko f. fujio'),
('e558bc74-936a-53f1-94df-16ef770d2e36','Sách demo thanh toán','sach-demo-thanh-toan','sach demo thanh toan bookora');
INSERT IGNORE INTO WorkAuthor (workId, authorId) VALUES
('6f51a662-0988-579f-a73b-359a0b8553f4','afb0f275-f77c-57f8-b7d2-a39b4f869d94'),
('c0ccce39-81d7-5618-bcfc-c518305dbc38','9d171ff7-e82c-57a6-a332-8380499793c7'),
('0bd032fe-b07b-5a5a-afb3-b59a33d0f237','9d171ff7-e82c-57a6-a332-8380499793c7'),
('9b714f39-bd6a-5d3c-9489-2609cdb2fb21','50637083-0e46-5718-88c1-f6fd18cf7589'),
('1f08aac4-ad8f-5579-9a9d-3904b4ed1a4a','c43ed3b4-fdf9-5c71-8144-c4c53242e17e'),
('6c80f139-01be-5ca8-a4b6-e90e35351697','810b269f-d685-54f2-b2bf-3a86991b7ec3'),
('b1f5c6bd-af15-54ba-8b2e-e02623b4d3e6','368a60d8-038f-58b6-afe8-f352764c8e33'),
('c288ef4c-388c-5904-b0b6-a159d8a1df4a','8cdfee9c-397e-5e8f-86a5-d1a5ffb24260'),
('56579d28-da96-5998-be5f-dbf084e88a8f','9d171ff7-e82c-57a6-a332-8380499793c7'),
('a67435c3-c211-54b1-80b8-1dace8926570','2cf7e0f6-8d3e-578a-a3e1-a8a64dd16488'),
('0fc0c80a-7cf4-5ba8-a69f-cfa2c8d13673','48ee4e46-cd03-5e03-98ab-8061514c79c9'),
('6b3137aa-63cb-5956-88e2-b3a1415a4783','5d60787a-f408-57df-9def-66418b285017'),
('e558bc74-936a-53f1-94df-16ef770d2e36','9a3a7234-9260-5aed-8020-3848884f12c5');
INSERT IGNORE INTO WorkCategory (workId, categoryId) VALUES
('6f51a662-0988-579f-a73b-359a0b8553f4','9954cb98-c4b3-53c7-93d7-d39b46893bfe'),
('c0ccce39-81d7-5618-bcfc-c518305dbc38','d5051b79-2449-5c17-a1dc-caccf6e84c36'),
('0bd032fe-b07b-5a5a-afb3-b59a33d0f237','d5051b79-2449-5c17-a1dc-caccf6e84c36'),
('9b714f39-bd6a-5d3c-9489-2609cdb2fb21','d5051b79-2449-5c17-a1dc-caccf6e84c36'),
('1f08aac4-ad8f-5579-9a9d-3904b4ed1a4a','9c943378-89e5-5616-8588-2dda7dfc90e0'),
('6c80f139-01be-5ca8-a4b6-e90e35351697','e9cba63b-8956-57fe-911a-106b010365ef'),
('b1f5c6bd-af15-54ba-8b2e-e02623b4d3e6','27c33320-2b26-514f-96b7-dfaca3ec18ed'),
('c288ef4c-388c-5904-b0b6-a159d8a1df4a','e9cba63b-8956-57fe-911a-106b010365ef'),
('56579d28-da96-5998-be5f-dbf084e88a8f','d5051b79-2449-5c17-a1dc-caccf6e84c36'),
('a67435c3-c211-54b1-80b8-1dace8926570','9c943378-89e5-5616-8588-2dda7dfc90e0'),
('0fc0c80a-7cf4-5ba8-a69f-cfa2c8d13673','d5051b79-2449-5c17-a1dc-caccf6e84c36'),
('6b3137aa-63cb-5956-88e2-b3a1415a4783','9954cb98-c4b3-53c7-93d7-d39b46893bfe'),
('e558bc74-936a-53f1-94df-16ef770d2e36','d5051b79-2449-5c17-a1dc-caccf6e84c36');
INSERT IGNORE INTO Edition (editionId, workId, publisherId, isbn, format, listPrice, salePrice, costPrice, weightGram, businessStatus) VALUES
('d2640a6d-a8ea-52d4-b181-b42e21f7cfdb','6f51a662-0988-579f-a73b-359a0b8553f4','5ac66fb0-3c13-568a-bb23-b60699c176df','9786040000019','Bìa mềm',68000,54000,40800,300,'ON_SALE'),
('e35fb4cd-0e27-5eb4-a123-a38362dad299','c0ccce39-81d7-5618-bcfc-c518305dbc38','aa6840d9-013c-51b5-a21e-04748c87c512','9786040000026','Bìa mềm',125000,NULL,75000,300,'ON_SALE'),
('026b0391-b520-5fc8-9163-caf9f876e8a3','0bd032fe-b07b-5a5a-afb3-b59a33d0f237','aa6840d9-013c-51b5-a21e-04748c87c512','9786040000033','Bìa mềm',110000,99000,66000,300,'ON_SALE'),
('1d8f07cf-7bf7-5d7f-bfca-aae3faa15a2d','9b714f39-bd6a-5d3c-9489-2609cdb2fb21','7ebaea83-39ec-535a-b72a-3aab3c25eb8a','9786040000040','Bìa mềm',79000,NULL,47400,300,'ON_SALE'),
('a756a5b5-c89f-587f-8820-218cb0119a23','1f08aac4-ad8f-5579-9a9d-3904b4ed1a4a','9bbb08d8-1520-5740-b2c1-a49dbbe55004','9786040000057','Bìa mềm',86000,73000,51600,300,'ON_SALE'),
('6e4a6d6d-0017-5557-a9d7-a6a826649455','6c80f139-01be-5ca8-a4b6-e90e35351697','cc9dbe0c-b13d-5bea-894e-3816043adfa1','9786040000064','Bìa mềm',229000,NULL,137400,300,'ON_SALE'),
('1f0e40cb-f0f5-5b4e-a763-a66769307445','b1f5c6bd-af15-54ba-8b2e-e02623b4d3e6','9d1dc723-b1b6-5f49-baee-4a5f13ccade0','9786040000071','Bìa mềm',450000,405000,270000,300,'ON_SALE'),
('77bfae1b-b21f-5f93-a404-4d56d9b85f43','c288ef4c-388c-5904-b0b6-a159d8a1df4a','aa6840d9-013c-51b5-a21e-04748c87c512','9786040000088','Bìa mềm',98000,NULL,58800,300,'ON_SALE'),
('d57581df-29a0-5a2b-bc0c-abfdcebe607c','56579d28-da96-5998-be5f-dbf084e88a8f','aa6840d9-013c-51b5-a21e-04748c87c512','9786040000095','Bìa mềm',82000,NULL,49200,300,'ON_SALE'),
('a1c8a85e-fe9e-5f49-8ba5-e748a1b0f4da','a67435c3-c211-54b1-80b8-1dace8926570','46704a95-1d5b-5993-b887-51dd758c3325','9786040000101','Bìa mềm',189000,151000,113400,300,'ON_SALE'),
('3f935860-5874-51c8-b3a8-d339a0f572d8','0fc0c80a-7cf4-5ba8-a69f-cfa2c8d13673','fdd39376-5149-566d-940c-410a6d2b3179','9786040000118','Bìa mềm',55000,NULL,33000,300,'ON_SALE'),
('d57aae8b-5de8-55f8-81fd-bf6d244b4f8b','6b3137aa-63cb-5956-88e2-b3a1415a4783','5ac66fb0-3c13-568a-bb23-b60699c176df','9786040000125','Bìa mềm',22000,NULL,13200,300,'ON_SALE'),
('7f1e55fb-b4e0-5f3e-9444-552ad257fd4a','e558bc74-936a-53f1-94df-16ef770d2e36','72ea7bd2-0fa8-53e3-bafb-5a265d02d1d9','9786040000132','Bìa mềm',5000,NULL,3000,300,'ON_SALE');
INSERT IGNORE INTO Inventory (editionId, qtyOnHand) VALUES
('d2640a6d-a8ea-52d4-b181-b42e21f7cfdb',20),
('e35fb4cd-0e27-5eb4-a123-a38362dad299',27),
('026b0391-b520-5fc8-9163-caf9f876e8a3',34),
('1d8f07cf-7bf7-5d7f-bfca-aae3faa15a2d',41),
('a756a5b5-c89f-587f-8820-218cb0119a23',48),
('6e4a6d6d-0017-5557-a9d7-a6a826649455',25),
('1f0e40cb-f0f5-5b4e-a763-a66769307445',32),
('77bfae1b-b21f-5f93-a404-4d56d9b85f43',39),
('d57581df-29a0-5a2b-bc0c-abfdcebe607c',46),
('a1c8a85e-fe9e-5f49-8ba5-e748a1b0f4da',23),
('3f935860-5874-51c8-b3a8-d339a0f572d8',30),
('d57aae8b-5de8-55f8-81fd-bf6d244b4f8b',37),
('7f1e55fb-b4e0-5f3e-9444-552ad257fd4a',44);
