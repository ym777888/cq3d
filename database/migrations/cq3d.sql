-- CQ3D 统一初始化与升级脚本。MySQL 8.0.16+，先备份并选择目标库，再完整运行本文件。
-- 迁移专用过程仅在执行期间使用。禁止在同一连接中混入业务事务。
SET NAMES utf8mb4;
DELIMITER $$
DROP PROCEDURE IF EXISTS cq3d_apply_schema_updates$$
CREATE PROCEDURE cq3d_apply_schema_updates()
SQL SECURITY INVOKER
BEGIN
  DECLARE v INT DEFAULT 0;
  DECLARE latest INT DEFAULT 20;
  DECLARE lock_name VARCHAR(64);
  DECLARE acquired INT DEFAULT 0;
  DECLARE old_engine VARCHAR(64) DEFAULT @@SESSION.default_storage_engine;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    SET SESSION default_storage_engine = old_engine;
    IF acquired = 1 THEN DO RELEASE_LOCK(lock_name); END IF;
    RESIGNAL;
  END;

  SET lock_name = SHA2(CONCAT('cq3d:upgrade:',DATABASE()),256);
  SELECT GET_LOCK(lock_name,0) INTO acquired;
  IF COALESCE(acquired,0) <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='数据库正在升级，请稍后重试';
  END IF;
  SET SESSION default_storage_engine = InnoDB;

  -- 仅接管空库或带连续项目版本记录的库，防止误选库后写入初始数据。
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='schema_versions') THEN
    SELECT COALESCE(MAX(version_no),0) INTO v FROM schema_versions;
    IF v > latest OR (SELECT COUNT(*) FROM schema_versions) <> v
       OR EXISTS (SELECT 1 FROM schema_versions WHERE version_no < 1) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='数据库版本超前或不连续，已停止升级';
    END IF;
    IF v < 2 AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE()
        AND table_name NOT IN ('schema_versions','operators','members','api_grants','games','play_rules','periods',
        'draw_results','chase_tasks','order_batches','orders','wallets','ledger_entries','announcements','chat_messages','audit_events')) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='版本与现有表不符，已停止升级';
    END IF;
    IF v >= 2 AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='games' AND column_name='close_seconds') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='缺少项目核心结构，请核对数据库和版本';
    END IF;
  ELSEIF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE()) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='非空库缺少 schema_versions，请核对目标库';
  END IF;

  -- 仅允许 MySQL 5.7 对已迁移到 18 的兼容库继续升级，避免解析旧版窗口函数。
  IF v < 18 AND 1 /*!80016 AND 0 */ THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='初始化及历史版本升级需要 MySQL 8.0.16+';
  END IF;

  -- version 1
  IF v < 1 THEN
    CREATE TABLE IF NOT EXISTS schema_versions (
      version_no INT PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;
    INSERT INTO schema_versions(version_no) VALUES (1);
  END IF;

  -- version 2
  IF v < 2 THEN
    -- MySQL 8.0.16+, InnoDB, UTC. No live accounts or credentials.


    CREATE TABLE IF NOT EXISTS operators (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     login VARCHAR(64) NOT NULL UNIQUE,
     password_hash VARCHAR(255) NOT NULL,
     role_code VARCHAR(32) NOT NULL,
     enabled BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS members (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     login VARCHAR(64) NOT NULL UNIQUE,
     password_hash VARCHAR(255) NOT NULL,
     state ENUM('active','frozen') NOT NULL DEFAULT 'active',
     rebate_percent DECIMAL(5,2) NOT NULL DEFAULT 0 CHECK(rebate_percent BETWEEN 0 AND 100),
     preferences JSON,
     created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS api_grants (
     member_id BIGINT UNSIGNED PRIMARY KEY,
     enabled BOOLEAN NOT NULL DEFAULT FALSE,
     token_digest BINARY(32) UNIQUE,
     expires_at DATETIME,
     FOREIGN KEY(member_id) REFERENCES members(id)
    );
    CREATE TABLE IF NOT EXISTS games (
     game VARCHAR(16) PRIMARY KEY,
     title VARCHAR(48) NOT NULL UNIQUE,
     family ENUM('PC28','3D') NOT NULL,
     close_seconds INT UNSIGNED NOT NULL DEFAULT 30,
     enabled BOOLEAN NOT NULL DEFAULT FALSE
    );
    INSERT INTO games(game,title,family) VALUES
     ('pc28','加拿大PC28','PC28'),('ca3d','加拿大28(3D)','3D'),
     ('bingo','宾果28(3D)','3D'),('fc3d','福彩3D','3D'),('pl3','体彩排列3','3D')
    ON DUPLICATE KEY UPDATE game=games.game;
    CREATE TABLE IF NOT EXISTS play_rules (
     game VARCHAR(16) NOT NULL,
     play VARCHAR(32) NOT NULL,
     option_key VARCHAR(80) NOT NULL DEFAULT '',
     odds DECIMAL(12,4) NOT NULL CHECK(odds>0),
     min_amount DECIMAL(14,2) NOT NULL DEFAULT 1,
     max_amount DECIMAL(14,2) NOT NULL DEFAULT 100000,
     enabled BOOLEAN NOT NULL DEFAULT FALSE,
     PRIMARY KEY(game,play,option_key),
     FOREIGN KEY(game) REFERENCES games(game),
     CHECK(min_amount>=1 AND max_amount BETWEEN min_amount AND 100000)
    );
    CREATE TABLE IF NOT EXISTS periods (
     game VARCHAR(16) NOT NULL,
     period VARCHAR(32) NOT NULL,
     opens_at DATETIME(3) NOT NULL,
     closes_at DATETIME(3) NOT NULL,
     draw_at DATETIME(3) NOT NULL,
     state ENUM('scheduled','open','closed','drawn','void') NOT NULL,
     PRIMARY KEY(game,period),
     FOREIGN KEY(game) REFERENCES games(game),
     CHECK(opens_at<closes_at AND closes_at<=draw_at),
     INDEX(state,closes_at)
    );
    CREATE TABLE IF NOT EXISTS draw_results (
     game VARCHAR(16) NOT NULL,
     period VARCHAR(32) NOT NULL,
     digits CHAR(3) NOT NULL CHECK(digits REGEXP '^[0-9]{3}$'),
     source_code VARCHAR(64) NOT NULL,
     source_period VARCHAR(64),
     raw_numbers JSON,
     transform_version VARCHAR(32),
     published_at DATETIME(3) NOT NULL,
     PRIMARY KEY(game,period),
     FOREIGN KEY(game,period) REFERENCES periods(game,period),
     INDEX(game,published_at)
    );
    CREATE TABLE IF NOT EXISTS chase_tasks (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     member_id BIGINT UNSIGNED NOT NULL,
     game VARCHAR(16) NOT NULL,
     selections JSON NOT NULL,
     remaining INT UNSIGNED NOT NULL,
     state ENUM('running','paused','finished') NOT NULL,
     UNIQUE(id,member_id,game),
     FOREIGN KEY(member_id) REFERENCES members(id),
     FOREIGN KEY(game) REFERENCES games(game)
    );
    CREATE TABLE IF NOT EXISTS order_batches (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     member_id BIGINT UNSIGNED NOT NULL,
     request_key VARCHAR(80) NOT NULL,
     game VARCHAR(16) NOT NULL,
     period VARCHAR(32) NOT NULL,
     source ENUM('selection','quick','chat','api','chase') NOT NULL,
     task_id BIGINT UNSIGNED,
     tag VARCHAR(128),
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     UNIQUE(member_id,request_key),
     UNIQUE(id,game),
     UNIQUE(task_id,period),
     FOREIGN KEY(member_id) REFERENCES members(id),
     FOREIGN KEY(game,period) REFERENCES periods(game,period),
     FOREIGN KEY(task_id,member_id,game) REFERENCES chase_tasks(id,member_id,game),
     INDEX(member_id,created_at), INDEX(created_at,game)
    );
    CREATE TABLE IF NOT EXISTS orders (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     batch_id BIGINT UNSIGNED NOT NULL,
     game VARCHAR(16) NOT NULL,
     play VARCHAR(32) NOT NULL,
     option_key VARCHAR(80) NOT NULL DEFAULT '',
     selection JSON NOT NULL,
     odds_snapshot DECIMAL(12,4) NOT NULL CHECK(odds_snapshot>0),
     rebate_snapshot DECIMAL(5,2) NOT NULL CHECK(rebate_snapshot BETWEEN 0 AND 100),
     amount DECIMAL(14,2) NOT NULL CHECK(amount BETWEEN 1 AND 100000),
     state ENUM('pending','cancelled','settled') NOT NULL DEFAULT 'pending',
     prize DECIMAL(18,2) NOT NULL DEFAULT 0,
     finished_at DATETIME(3),
     FOREIGN KEY(batch_id,game) REFERENCES order_batches(id,game),
     FOREIGN KEY(game,play,option_key) REFERENCES play_rules(game,play,option_key),
     CHECK(prize>=0 AND (state='settled' OR prize=0)),
     CHECK((state='pending')=(finished_at IS NULL)),
     INDEX(state,batch_id)
    );
    CREATE TABLE IF NOT EXISTS wallets (
     member_id BIGINT UNSIGNED PRIMARY KEY,
     balance DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK(balance>=0),
     revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
     FOREIGN KEY(member_id) REFERENCES members(id)
    );
    CREATE TABLE IF NOT EXISTS ledger_entries (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     member_id BIGINT UNSIGNED NOT NULL,
     event_key VARCHAR(96) NOT NULL UNIQUE,
     batch_id BIGINT UNSIGNED,
     order_id BIGINT UNSIGNED,
     kind ENUM('initial','debit','refund','payout','rebate','adjustment') NOT NULL,
     delta DECIMAL(18,2) NOT NULL,
     balance_after DECIMAL(18,2) NOT NULL CHECK(balance_after>=0),
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     FOREIGN KEY(member_id) REFERENCES wallets(member_id),
     FOREIGN KEY(batch_id) REFERENCES order_batches(id),
     FOREIGN KEY(order_id) REFERENCES orders(id),
     UNIQUE(order_id,kind),
     INDEX(member_id,created_at)
    );
    CREATE TABLE IF NOT EXISTS announcements (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     title VARCHAR(100) NOT NULL,
     body TEXT NOT NULL,
     author_id BIGINT UNSIGNED NOT NULL,
     published_at DATETIME(3) COMMENT 'NULL 表示草稿或已撤回',
     FOREIGN KEY(author_id) REFERENCES operators(id)
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     game VARCHAR(16) NOT NULL,
     period VARCHAR(32),
     member_id BIGINT UNSIGNED COMMENT '系统消息无会员',
     body TEXT NOT NULL,
     hidden BOOLEAN NOT NULL DEFAULT FALSE,
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     FOREIGN KEY(game) REFERENCES games(game),
     FOREIGN KEY(game,period) REFERENCES periods(game,period),
     FOREIGN KEY(member_id) REFERENCES members(id),
     INDEX(game,created_at)
    );
    CREATE TABLE IF NOT EXISTS audit_events (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     operator_id BIGINT UNSIGNED NOT NULL,
     action_code VARCHAR(64) NOT NULL,
     target_ref VARCHAR(160) NOT NULL,
     reason VARCHAR(200),
     changes JSON COMMENT '仅写入允许审计的非敏感字段差异',
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     FOREIGN KEY(operator_id) REFERENCES operators(id),
     INDEX(operator_id,created_at), INDEX(target_ref,created_at)
    );
    INSERT INTO schema_versions(version_no) VALUES (2);
  END IF;

  -- version 3
  IF v < 3 THEN
    -- Public lookup links only. These URLs are never used as draw feeds.
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema=DATABASE() AND table_name='games' AND column_name='official_draw_url') THEN
      ALTER TABLE games ADD COLUMN official_draw_url VARCHAR(2048) NULL
        COMMENT '官方开奖查询网址，未确认或已清空时为 NULL';
      UPDATE games SET official_draw_url='https://www.cwl.gov.cn/ygkj/wqkjgg/fc3d/' WHERE game='fc3d';
      UPDATE games SET official_draw_url='https://m.lottery.gov.cn/zst/tbsj/' WHERE game='pl3';
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (3);
  END IF;

  -- version 4
  IF v < 4 THEN
    -- Local wall times. Never cast these TIME columns to UTC timestamps without a date.
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema=DATABASE() AND table_name='games' AND column_name='hours_mode') THEN
      ALTER TABLE games
       ADD COLUMN hours_mode ENUM('reference','custom','pending') NOT NULL DEFAULT 'pending',
       ADD COLUMN hours_zone VARCHAR(64) NULL COMMENT 'IANA time zone',
       ADD COLUMN opens_local TIME NULL COMMENT 'Daily start inclusive',
       ADD COLUMN closes_local TIME NULL COMMENT 'Exclusive, next day if earlier than start',
       ADD CONSTRAINT chk_game_hours CHECK (
         (hours_mode='pending' AND hours_zone IS NULL AND opens_local IS NULL AND closes_local IS NULL)
         OR (hours_mode IN ('reference','custom') AND hours_zone IS NOT NULL
           AND hours_zone IN ('Asia/Shanghai','Asia/Taipei','America/Vancouver','UTC')
           AND opens_local IS NOT NULL AND closes_local IS NOT NULL
           AND opens_local BETWEEN '00:00:00' AND '23:59:00'
           AND closes_local BETWEEN '00:00:00' AND '23:59:00'
           AND SECOND(opens_local)=0 AND SECOND(closes_local)=0 AND opens_local<>closes_local)
       );
      UPDATE games SET hours_mode='reference',hours_zone='America/Vancouver',opens_local='04:30:00',closes_local='04:00:00' WHERE game IN ('pc28','ca3d');
      UPDATE games SET hours_mode='reference',hours_zone='Asia/Taipei',opens_local='07:05:00',closes_local='23:55:00' WHERE game='bingo';
      UPDATE games SET hours_mode='reference',hours_zone='Asia/Shanghai',opens_local='20:50:00',closes_local='20:45:00' WHERE game='fc3d';
      UPDATE games SET hours_mode='reference',hours_zone='Asia/Shanghai',opens_local='21:10:00',closes_local='21:00:00' WHERE game='pl3';
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (4);
  END IF;

  -- version 5
  /*!80016
  IF v < 5 THEN
    CREATE TABLE IF NOT EXISTS agents (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     login VARCHAR(32) NOT NULL UNIQUE,
     password_hash VARCHAR(255) NOT NULL,
     invite_code CHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
     rate_bp SMALLINT UNSIGNED NOT NULL CHECK(rate_bp<=10000) COMMENT '百分之一百分点，100 表示 1%',
     enabled BOOLEAN NOT NULL DEFAULT TRUE,
     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;

    -- 注册事务只插入一次。会员主键排除多代理，联合键约束分成归属。
    CREATE TABLE IF NOT EXISTS agent_members (
     member_id BIGINT UNSIGNED PRIMARY KEY,
     agent_id BIGINT UNSIGNED NOT NULL,
     bound_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     UNIQUE(agent_id,member_id),
     FOREIGN KEY(member_id) REFERENCES members(id),
     FOREIGN KEY(agent_id) REFERENCES agents(id)
    ) ENGINE=InnoDB;

    CREATE TABLE IF NOT EXISTS auth_sessions (
     digest BINARY(32) PRIMARY KEY,
     member_id BIGINT UNSIGNED,
     agent_id BIGINT UNSIGNED,
     operator_id BIGINT UNSIGNED,
     expires_at DATETIME NOT NULL,
     CHECK((member_id IS NOT NULL)+(agent_id IS NOT NULL)+(operator_id IS NOT NULL)=1),
     FOREIGN KEY(member_id) REFERENCES members(id),
     FOREIGN KEY(agent_id) REFERENCES agents(id),
     FOREIGN KEY(operator_id) REFERENCES operators(id),
     INDEX(expires_at)
    ) ENGINE=InnoDB;

    -- 不混入正式订单及钱包。演示额度只由该会员的模拟订单推导。
    CREATE TABLE IF NOT EXISTS demo_orders (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     member_id BIGINT UNSIGNED NOT NULL,
     request_id CHAR(36) NOT NULL,
     line_no SMALLINT UNSIGNED NOT NULL,
     game VARCHAR(48) NOT NULL,
     period VARCHAR(32) NOT NULL,
     content VARCHAR(255) NOT NULL,
     tag VARCHAR(128) NOT NULL,
     source ENUM('selection','quick') NOT NULL,
     cents INT UNSIGNED NOT NULL CHECK(cents BETWEEN 100 AND 10000000),
     prize_cents INT UNSIGNED NOT NULL DEFAULT 0,
     state ENUM('pending','cancelled','settled') NOT NULL DEFAULT 'pending',
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     finished_at DATETIME(3),
     CHECK((state='pending')=(finished_at IS NULL)),
     CHECK(state='settled' OR prize_cents=0),
     UNIQUE(member_id,request_id,line_no),
     UNIQUE(id,member_id),
     INDEX(member_id,state,id),
     FOREIGN KEY(member_id) REFERENCES members(id)
    ) ENGINE=InnoDB;

    CREATE TABLE IF NOT EXISTS demo_commissions (
     order_id BIGINT UNSIGNED PRIMARY KEY,
     member_id BIGINT UNSIGNED NOT NULL,
     agent_id BIGINT UNSIGNED NOT NULL,
     rate_bp SMALLINT UNSIGNED NOT NULL CHECK(rate_bp<=10000),
     amount_cents INT UNSIGNED NOT NULL,
     credited_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     FOREIGN KEY(order_id,member_id) REFERENCES demo_orders(id,member_id),
     FOREIGN KEY(agent_id,member_id) REFERENCES agent_members(agent_id,member_id),
     INDEX(agent_id,credited_at)
    ) ENGINE=InnoDB;
    INSERT INTO schema_versions(version_no) VALUES (5);
  END IF;
  */

  -- version 6
  /*!80016
  IF v < 6 THEN
    -- 仅旧版代理需要换码。保留旧码映射，已满足六位格式的代理不参与换码。
    IF EXISTS (SELECT 1 FROM agents WHERE invite_code NOT REGEXP '^[1-9][0-9]{5}$') THEN
      CREATE TABLE IF NOT EXISTS cq3d_invite_history (
        agent_id BIGINT UNSIGNED PRIMARY KEY,
        old_code CHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        new_code INT UNSIGNED NOT NULL UNIQUE CHECK(new_code BETWEEN 100000 AND 999999)
      ) ENGINE=InnoDB;
      IF NOT EXISTS (SELECT 1 FROM cq3d_invite_history) THEN
        INSERT INTO cq3d_invite_history(agent_id,old_code,new_code)
        SELECT id, invite_code, COALESCE(base,100000)
          + SUM(IF(base IS NULL AND rn=1,0,step_size)) OVER (ORDER BY id ROWS UNBOUNDED PRECEDING)
        FROM (
          SELECT id,invite_code,ROW_NUMBER() OVER (ORDER BY id) rn,1+FLOOR(RAND()*100) step_size,
            (SELECT MAX(CAST(invite_code AS UNSIGNED)) FROM agents WHERE invite_code REGEXP '^[1-9][0-9]{5}$') base
          FROM agents WHERE invite_code NOT REGEXP '^[1-9][0-9]{5}$'
        ) steps;
      END IF;
      UPDATE agents a JOIN cq3d_invite_history h ON a.id=h.agent_id
        SET a.invite_code=h.new_code WHERE a.invite_code=h.old_code;
    END IF;
    IF EXISTS (SELECT 1 FROM agents WHERE invite_code NOT REGEXP '^[1-9][0-9]{5}$') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='存在未转换的旧邀请码，停止升级';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_schema=DATABASE() AND table_name='agents' AND constraint_name='chk_agent_invite') THEN
      ALTER TABLE agents
        MODIFY invite_code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        ADD CONSTRAINT chk_agent_invite CHECK (invite_code REGEXP '^[1-9][0-9]{5}$');
    END IF;
    CREATE TABLE IF NOT EXISTS agent_invite_sequence (
     singleton TINYINT UNSIGNED PRIMARY KEY CHECK (singleton=1),
     last_code INT UNSIGNED NULL CHECK (last_code BETWEEN 100000 AND 999999)
    ) ENGINE=InnoDB;
    INSERT INTO agent_invite_sequence(singleton,last_code)
     SELECT 1,MAX(CAST(invite_code AS UNSIGNED)) FROM agents
     HAVING NOT EXISTS (SELECT 1 FROM agent_invite_sequence WHERE singleton=1);
    INSERT INTO schema_versions(version_no) VALUES (6);
  END IF;
  */

  -- version 7
  IF v < 7 THEN
    -- 仅记录会员只读接口的操作名和时间，不留凭据、参数及响应正文。
    CREATE TABLE IF NOT EXISTS member_api_calls (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
     member_id BIGINT UNSIGNED NOT NULL,
     operation ENUM('profile','orders') NOT NULL,
     called_at DATETIME(3) NOT NULL,
     FOREIGN KEY(member_id) REFERENCES members(id),
     INDEX(member_id,id)
    ) ENGINE=InnoDB;
    -- 追单由会员逐期确认。同一任务同一期的并发请求只能落一批。
    CREATE TABLE IF NOT EXISTS demo_chase_runs (
     task_id BIGINT UNSIGNED NOT NULL,
     member_id BIGINT UNSIGNED NOT NULL,
     game VARCHAR(16) NOT NULL,
     period VARCHAR(32) NOT NULL,
     request_id CHAR(36) NOT NULL,
     PRIMARY KEY(task_id,period),
     UNIQUE(member_id,request_id),
     FOREIGN KEY(task_id,member_id,game) REFERENCES chase_tasks(id,member_id,game)
    ) ENGINE=InnoDB;
    INSERT INTO schema_versions(version_no) VALUES (7);
  END IF;

  -- version 8
  IF v < 8 THEN
    -- 只保留最近签发的单次恢复码摘要。改密或恢复成功后立即置空。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema=DATABASE() AND table_name='members' AND column_name='recovery_digest') THEN
      ALTER TABLE members ADD COLUMN recovery_digest BINARY(32) NULL;
    END IF;
    -- 按编号排序保存双方，主键排除双向重复请求。
    CREATE TABLE IF NOT EXISTS member_contacts (
     low_id BIGINT UNSIGNED NOT NULL,
     high_id BIGINT UNSIGNED NOT NULL,
     sender_low BOOLEAN NOT NULL,
     accepted BOOLEAN NOT NULL DEFAULT FALSE,
     created_at DATETIME(3) NOT NULL,
     PRIMARY KEY(low_id,high_id),
     INDEX(high_id,low_id),
     CHECK(low_id<high_id),
     FOREIGN KEY(low_id) REFERENCES members(id),
     FOREIGN KEY(high_id) REFERENCES members(id)
    ) ENGINE=InnoDB;
    INSERT INTO schema_versions(version_no) VALUES (8);
  END IF;

  -- version 9
  IF v < 9 THEN
    -- 按彩种记录入群关系，历史好友、发言与旧订单不转换为群动态。
    CREATE TABLE IF NOT EXISTS game_room_members (
     game VARCHAR(16) NOT NULL,
     member_id BIGINT UNSIGNED NOT NULL,
     joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     PRIMARY KEY(game,member_id),
     FOREIGN KEY(game) REFERENCES games(game),
     FOREIGN KEY(member_id) REFERENCES members(id)
    ) ENGINE=InnoDB;
    -- 只投影服务器校验过的订单摘要，不公开原始输入和标签。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema=DATABASE() AND table_name='demo_orders' AND column_name='room_label') THEN
      ALTER TABLE demo_orders
       ADD COLUMN room_label VARCHAR(48) NULL,
       ADD COLUMN accepted_ms BIGINT UNSIGNED NULL,
       ADD INDEX idx_room_time(game,accepted_ms,id);
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (9);
  END IF;

  -- version 10
  IF v < 10 THEN
    -- 仅对首次新增的字段初始化站内周期，既有时段、启停和封盘设置原样保留。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='games' AND column_name='cycle_seconds') THEN
      ALTER TABLE games ADD COLUMN cycle_seconds INT UNSIGNED NULL COMMENT '站内期次时长（秒），不代表官方开奖频率';
    END IF;
    UPDATE games SET cycle_seconds=GREATEST(close_seconds+5,CASE WHEN game IN ('fc3d','pl3') THEN 86400 WHEN game='bingo' THEN 300 ELSE 180 END) WHERE cycle_seconds IS NULL;
    ALTER TABLE games MODIFY cycle_seconds INT UNSIGNED NOT NULL DEFAULT 180 COMMENT '站内期次时长（秒），不代表官方开奖频率';
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='periods' AND column_name='site_generated') THEN
      ALTER TABLE periods ADD COLUMN site_generated BOOLEAN NOT NULL DEFAULT FALSE COMMENT '站内调度器生成，非官方期次',
        ADD INDEX idx_cycle(game,site_generated,draw_at);
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (10);
  END IF;

  -- version 11
  IF v < 11 THEN
    -- 两段说明独立维护，不改变玩法参数。每列单独检测以允许中断重试。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='games' AND column_name='calculation_rules') THEN
      ALTER TABLE games ADD COLUMN calculation_rules TEXT NULL COMMENT '游戏计算规则说明';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='games' AND column_name='betting_rules') THEN
      ALTER TABLE games ADD COLUMN betting_rules TEXT NULL COMMENT '投注规则说明';
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (11);
  END IF;

  -- version 12
  IF v < 12 THEN
    -- 接口只存模板，不存凭据。两款加拿大玩法采用相同的加拿大28号码。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='games' AND column_name='latest_draw_api') THEN
      ALTER TABLE games ADD COLUMN latest_draw_api VARCHAR(2048) NULL COMMENT '博易网最新开奖查询模板';
    END IF;
    UPDATE games SET latest_draw_api=CONCAT('https://api.byw.bet/test?token={token}&t=',
      CASE game WHEN 'pc28' THEN 130 WHEN 'ca3d' THEN 130 WHEN 'bingo' THEN 136 WHEN 'fc3d' THEN 21 WHEN 'pl3' THEN 25 END,
      '&limit=5&nexttime=1&p=json') WHERE latest_draw_api IS NULL AND game IN ('pc28','ca3d','bingo','fc3d','pl3');
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='games' AND column_name='dated_draw_api') THEN
      ALTER TABLE games ADD COLUMN dated_draw_api VARCHAR(2048) NULL COMMENT '博易网按日期开奖查询模板';
    END IF;
    UPDATE games SET dated_draw_api=CONCAT('https://api.byw.bet/test?token={token}&t=',
      CASE game WHEN 'pc28' THEN 130 WHEN 'ca3d' THEN 130 WHEN 'bingo' THEN 136 WHEN 'fc3d' THEN 21 WHEN 'pl3' THEN 25 END,
      '&nexttime=1&p=json&date={date}') WHERE dated_draw_api IS NULL AND game IN ('pc28','ca3d','bingo','fc3d','pl3');
    INSERT INTO schema_versions(version_no) VALUES (12);
  END IF;

  -- version 13
  IF v < 13 THEN
    -- 扩容以保存带签名的完整接口密文，保留原有无密钥的试用模板。
    ALTER TABLE games
      MODIFY latest_draw_api TEXT NULL COMMENT '最新开奖接口密文或旧版试用模板',
      MODIFY dated_draw_api TEXT NULL COMMENT '日期开奖接口密文或旧版试用模板';
    INSERT INTO schema_versions(version_no) VALUES (13);
  END IF;

  -- version 14
  /*!80016
  IF v < 14 THEN
    -- 以秒为单位保存日程。仅单日一期的参考模式允许首尾同刻（完整 24 小时）。
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='games' AND constraint_name='chk_game_hours_v14') THEN
      ALTER TABLE games DROP CHECK chk_game_hours, ADD CONSTRAINT chk_game_hours_v14 CHECK (
        (hours_mode='pending' AND hours_zone IS NULL AND opens_local IS NULL AND closes_local IS NULL)
        OR (hours_mode IN ('reference','custom') AND hours_zone IS NOT NULL
          AND hours_zone IN ('Asia/Shanghai','Asia/Taipei','America/Vancouver','America/Los_Angeles','UTC')
          AND opens_local IS NOT NULL AND closes_local IS NOT NULL
          AND opens_local BETWEEN '00:00:00' AND '23:59:59'
          AND closes_local BETWEEN '00:00:00' AND '23:59:59'
          AND (opens_local<>closes_local OR (hours_mode='reference' AND game IN ('fc3d','pl3'))))
      );
    END IF;
    -- 只升级原参考值。保留自定义时段、独立调整的周期、封盘提前量、启停状态和历史期次。
    UPDATE games SET hours_zone='America/Los_Angeles',opens_local='04:29:30',closes_local='03:56:30',
      cycle_seconds=IF(cycle_seconds=180,210,cycle_seconds)
      WHERE game IN ('pc28','ca3d') AND hours_mode='reference' AND hours_zone='America/Vancouver'
        AND opens_local='04:30:00' AND closes_local='04:00:00';
    UPDATE games SET opens_local='07:00:00' WHERE game='bingo' AND hours_mode='reference'
      AND hours_zone='Asia/Taipei' AND opens_local='07:05:00' AND closes_local='23:55:00';
    UPDATE games SET opens_local='21:15:00',closes_local='21:15:00',close_seconds=IF(close_seconds=30 AND cycle_seconds=86400,1800,close_seconds)
      WHERE game='fc3d' AND hours_mode='reference' AND hours_zone='Asia/Shanghai' AND opens_local='20:50:00' AND closes_local='20:45:00';
    UPDATE games SET opens_local='21:25:00',closes_local='21:25:00',close_seconds=IF(close_seconds=30 AND cycle_seconds=86400,1500,close_seconds)
      WHERE game='pl3' AND hours_mode='reference' AND hours_zone='Asia/Shanghai' AND opens_local='21:10:00' AND closes_local='21:00:00';
    INSERT INTO schema_versions(version_no) VALUES (14);
  END IF;
  */

  -- version 15
  IF v < 15 THEN
    -- 仅保存当前开奖进程的运行快照，历史结果和账务仍以业务表为准。
    CREATE TABLE IF NOT EXISTS lottery_runtime (
      id TINYINT PRIMARY KEY,
      revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
      owner_id BIGINT UNSIGNED,
      snapshot JSON
    ) ENGINE=InnoDB;
    INSERT INTO lottery_runtime(id) VALUES(1) ON DUPLICATE KEY UPDATE id=id;
    INSERT INTO schema_versions(version_no) VALUES (15);
  END IF;

  -- version 16
  IF v < 16 THEN
    -- 控制指令绑定目标实例，新进程首次发布后自动清除，不能跨重启重放。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='lottery_runtime' AND column_name='restart_target') THEN
      ALTER TABLE lottery_runtime ADD COLUMN restart_target CHAR(36) NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='lottery_runtime' AND column_name='restart_at') THEN
      ALTER TABLE lottery_runtime ADD COLUMN restart_at BIGINT NULL;
    END IF;
    CREATE TABLE IF NOT EXISTS lottery_fetch_logs (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      fetched_at DATETIME(3) NOT NULL,
      kind ENUM('latest','date','page') NOT NULL,
      outcome ENUM('ok','request','invalid','conflict','save','ignored') NOT NULL,
      query_day CHAR(8),
      period VARCHAR(12),
      digits CHAR(3),
      row_count INT UNSIGNED NOT NULL,
      duration_ms INT UNSIGNED NOT NULL,
      INDEX(fetched_at), INDEX(kind,id), INDEX(outcome,id)
    ) ENGINE=InnoDB;
    INSERT INTO schema_versions(version_no) VALUES (16);
  END IF;

  -- version 17
  IF v < 17 THEN
    -- 旧请求无法还原当时预期的期号，保持 NULL。等待开奖不计入请求失败。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='lottery_fetch_logs' AND column_name='expected_period') THEN
      ALTER TABLE lottery_fetch_logs ADD COLUMN expected_period VARCHAR(12) NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='lottery_fetch_logs' AND column_name='outcome' AND column_type LIKE '%waiting%') THEN
      ALTER TABLE lottery_fetch_logs MODIFY outcome ENUM('ok','request','invalid','conflict','save','ignored','waiting') NOT NULL;
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (17);
  END IF;

  -- version 18
  IF v < 18 THEN
    -- 仅新会员浏览器会话允许无固定截止时间，旧会话原有期限不延长。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='auth_sessions' AND column_name='expires_at' AND is_nullable='YES') THEN
      ALTER TABLE auth_sessions MODIFY expires_at DATETIME NULL COMMENT '会员浏览器会话可为空，其他身份必须有失效时间';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='auth_sessions' AND constraint_name='chk_auth_browser_member') THEN
      ALTER TABLE auth_sessions ADD CONSTRAINT chk_auth_browser_member CHECK (expires_at IS NOT NULL OR member_id IS NOT NULL);
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (18);
  END IF;

  -- version 19
  IF v < 19 THEN
    -- wallets.balance 始终是可用金额，待审核提现合计即冻结额。原流水的冻结变动为零。
    CREATE TABLE IF NOT EXISTS fund_requests (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      member_id BIGINT UNSIGNED NOT NULL,
      request_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      kind ENUM('deposit','withdraw') NOT NULL,
      amount DECIMAL(15,2) NOT NULL CHECK(amount>0),
      remark VARCHAR(200) NOT NULL DEFAULT '',
      state ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      reviewer_id BIGINT UNSIGNED,
      review_note VARCHAR(200) NOT NULL DEFAULT '',
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      reviewed_at DATETIME(3),
      UNIQUE(member_id,request_key),
      INDEX(member_id,kind,state,id), INDEX(state,id),
      FOREIGN KEY(member_id) REFERENCES members(id),
      FOREIGN KEY(reviewer_id) REFERENCES operators(id),
      CHECK((state='pending')=(reviewer_id IS NULL)),
      CHECK((state='pending')=(reviewed_at IS NULL))
    ) ENGINE=InnoDB;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ledger_entries' AND column_name='kind' AND column_type LIKE '%withdraw_release%') THEN
      ALTER TABLE ledger_entries MODIFY kind ENUM('initial','debit','refund','payout','rebate','adjustment','deposit','withdraw_hold','withdraw','withdraw_release') NOT NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ledger_entries' AND column_name='frozen_delta') THEN
      ALTER TABLE ledger_entries ADD COLUMN frozen_delta DECIMAL(18,2) NOT NULL DEFAULT 0;
    END IF;
    INSERT INTO schema_versions(version_no) VALUES (19);
  END IF;

  -- version 20
  IF v < 20 THEN
    CREATE TABLE IF NOT EXISTS global_parameters (
      param_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
      param_name VARCHAR(64) NOT NULL,
      param_value LONGTEXT NOT NULL,
      group_tag VARCHAR(40) NOT NULL,
      remark VARCHAR(500) NOT NULL DEFAULT '',
      revision INT UNSIGNED NOT NULL DEFAULT 1,
      updated_at DATETIME(3) NULL,
      INDEX(group_tag,param_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    -- 升级中断后重试时，已有配置原样保留。
    INSERT INTO global_parameters(param_key,param_name,param_value,group_tag,remark,updated_at) VALUES
      ('platform.name','平台名称','CQ3D','平台','会员端平台名称',NULL),
      ('platform.line','服务器线路','主线路','平台','当前服务器线路显示名称',NULL),
      ('platform.serviceUrl','客服URL','','平台','在线客服链接，留空关闭入口',NULL),
      ('bet.min','单注最小额','1','投注','与玩法最低金额取较高值',NULL),
      ('bet.max','单注最大额','100000','投注','与玩法最高金额取较低值',NULL),
      ('withdraw.min','提现最小额','0.01','提现','单次提现最低金额',NULL),
      ('withdraw.max','提现最大额','9999999999999.99','提现','单次提现最高金额',NULL),
      ('withdraw.daily','每日提现限额','','提现','每位会员按北京时间申请日累计待审及已通过金额，留空不限',NULL)
    ON DUPLICATE KEY UPDATE revision=revision;
    INSERT INTO schema_versions(version_no) VALUES (20);
  END IF;

  -- end versions
  SET SESSION default_storage_engine = old_engine;
  DO RELEASE_LOCK(lock_name);
  SET acquired = 0;
  SELECT DATABASE() AS target_schema, v AS previous_version, MAX(version_no) AS current_version FROM schema_versions;
END$$
CALL cq3d_apply_schema_updates()$$
DROP PROCEDURE cq3d_apply_schema_updates$$
DELIMITER ;
