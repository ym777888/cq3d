#!/bin/bash
# 仅使用一次性本地数据目录和私有 socket，禁止连接现有 MySQL 服务。
set -eu
cd "$(dirname "$0")/../../database/migrations"
[ "$(find .. -type f -iname '*.sql')" = "../migrations/cq3d.sql" ] || { echo "仅允许 database/migrations/cq3d.sql"; exit 1; }
# 即使已有历史版本，MySQL 5.7 创建过程时也会解析所有未加版本注释的分支。
if grep -Ei 'JSON_TABLE[[:space:]]*\(' cq3d.sql; then echo "升级过程不可直接依赖 JSON_TABLE"; exit 1; fi
latest=$(awk '/DECLARE latest INT DEFAULT/ {print $5+0}' cq3d.sql)
[ "$latest" -ge 9 ] && [ "$latest" = "$(grep -c '^  -- version ' cq3d.sql)" ] || { echo "版本编号与脚本不一致"; exit 1; }
dir=$(mktemp -d /tmp/cq3d.XXXXXXXX)
socket="$dir/mysql.sock"
client=(mysql --no-defaults --protocol=socket --socket="$socket" -uroot)
cleanup(){
 if [ -S "$socket" ]; then mysqladmin --no-defaults --protocol=socket --socket="$socket" -uroot shutdown; fi
 rm -rf "$dir"
}
trap cleanup EXIT
mysqld --no-defaults --initialize-insecure --datadir="$dir/data" --log-error="$dir/init.log" || { tail "$dir/init.log"; exit 1; }
mysqld --no-defaults --datadir="$dir/data" --skip-networking --mysqlx=OFF --socket="$socket" --pid-file="$dir/pid" --log-error="$dir/run.log" --daemonize || { tail "$dir/run.log"; exit 1; }
"${client[@]}" -e 'CREATE DATABASE fresh CHARACTER SET utf8mb4; CREATE DATABASE upgraded CHARACTER SET utf8mb4'
# 从同一个文件截取历史版本，验证多次分段升级与空库得到相同结构。
apply(){
 "${client[@]}" "$1" <cq3d.sql
}
prefix(){
 awk -v target="$2" '/^  -- version / && $3>target {skip=1} /^  -- end versions/ {skip=0} !skip' cq3d.sql | "${client[@]}" "$1"
}
dump(){
 mysqldump --no-defaults --protocol=socket --socket="$socket" -uroot --skip-comments --skip-dump-date --no-tablespaces --order-by-primary "$1"
}
apply fresh
for ((version=1; version<latest; version++)); do prefix upgraded "$version" >/dev/null; done
apply upgraded
for db in fresh upgraded; do
 dump "$db" | sed '/^INSERT INTO .schema_versions. /d' >"$dir/$db"
 "${client[@]}" -N "$db" -e 'SELECT version_no FROM schema_versions ORDER BY version_no' >>"$dir/$db"
done
diff -q "$dir/fresh" "$dir/upgraded"
[ "$("${client[@]}" -N fresh -e 'SELECT MAX(version_no) FROM schema_versions')" = "$latest" ] || exit 1
"${client[@]}" -e "CREATE DATABASE future; CREATE TABLE future.schema_versions LIKE fresh.schema_versions; INSERT INTO future.schema_versions SELECT * FROM fresh.schema_versions; INSERT INTO future.schema_versions(version_no) VALUES($latest+1)"
if apply future 2>/dev/null; then echo "错误接管高版本库"; exit 1; fi

# 旧版已发布公告升级后保留原分类语义；模拟加列成功但版本登记中断。
"${client[@]}" -e "CREATE DATABASE notice_upgrade CHARACTER SET utf8mb4"
prefix notice_upgrade 28 >/dev/null
"${client[@]}" notice_upgrade <<'SQL'
INSERT INTO operators(login,password_hash,role_code) VALUES('noticeFixture','x','admin');
INSERT INTO announcements(title,body,author_id,published_at) VALUES('old','legacy',LAST_INSERT_ID(),'2025-01-01');
SQL
prefix notice_upgrade 29 >/dev/null
[ "$("${client[@]}" -N notice_upgrade -e "SELECT COUNT(*) FROM announcements WHERE category='home' AND body='legacy' AND published_at='2025-01-01'")" = 1 ]
"${client[@]}" notice_upgrade -e "UPDATE announcements SET category='ad'; DELETE FROM schema_versions WHERE version_no=29"
prefix notice_upgrade 29 >/dev/null
[ "$("${client[@]}" -N notice_upgrade -e "SELECT COUNT(*) FROM announcements WHERE category='ad'")" = 1 ]

# 回调域名升级只沿用唯一旧值，冲突时不选择任意一个站点。
for db in one_site mixed_sites; do
 "${client[@]}" -e "CREATE DATABASE $db CHARACTER SET utf8mb4"
 prefix "$db" 21 >/dev/null
 "${client[@]}" "$db" -e "UPDATE payment_channels SET settings=JSON_OBJECT('site','https://one.example','icon','wechat') WHERE code='wutong'"
 expected='https://one.example'
 if [ "$db" = mixed_sites ]; then
   "${client[@]}" "$db" -e "INSERT INTO payment_channels(code,name,settings) VALUES('wutong_0123456789abcdef','second',JSON_OBJECT('site','https://two.example'))"
   expected=''
 fi
 apply "$db" >/dev/null
 apply "$db" >/dev/null
 [ "$("${client[@]}" -N "$db" -e "SELECT COUNT(*) FROM global_parameters WHERE param_key='payment.callbackUrl' AND param_value='$expected'")" = 1 ]
 [ "$("${client[@]}" -N "$db" -e "SELECT COUNT(*) FROM payment_channels WHERE JSON_CONTAINS_PATH(settings,'one','$.site')")" = 0 ]
 [ "$("${client[@]}" -N "$db" -e "SELECT COUNT(*) FROM payment_site_history WHERE previous_site='https://one.example'")" = 1 ]
 [ "$("${client[@]}" -N "$db" -e "SELECT JSON_UNQUOTE(JSON_EXTRACT(settings,'$.icon')) FROM payment_channels WHERE code='wutong'")" = wechat ]
done

# 原始代理码存档，已有绑定、历史订单、运营配置与发码序列不得被重新初始化。
"${client[@]}" -e 'CREATE DATABASE legacy CHARACTER SET utf8mb4; CREATE DATABASE unrelated; CREATE TABLE unrelated.keep_me (id INT)'
if apply unrelated 2>"$dir/unrelated.err"; then echo "错误接管未登记的库"; exit 1; fi
grep -Fq '目标库 [unrelated] 非空且缺少 schema_versions' "$dir/unrelated.err"
[ "$("${client[@]}" -N unrelated -e 'SHOW TABLES')" = keep_me ] || exit 1
# 版本表结构异常必须保留 MySQL 的列错误，不能回退成空库初始化。
"${client[@]}" -e 'CREATE DATABASE malformed; CREATE TABLE malformed.schema_versions (wrong_column INT)'
if apply malformed 2>"$dir/malformed.err"; then echo "错误接管异常版本表"; exit 1; fi
grep -Fq 'ERROR 1054' "$dir/malformed.err"
prefix legacy 5
"${client[@]}" legacy <<'SQL'
INSERT INTO agents(id,login,password_hash,invite_code,rate_bp,enabled) VALUES
 (9,'third','','ABCDEF123456',300,1),(2,'first','','123456ABCDEF',100,1),(5,'second','','FFFF0000FFFF',200,0);
INSERT INTO members(id,login,password_hash) VALUES (1,'fixture','');
INSERT INTO agent_members(member_id,agent_id) VALUES (1,9);
INSERT INTO demo_orders(member_id,request_id,line_no,game,period,content,tag,source,cents)
 VALUES(1,UUID(),0,'福彩3D','1','测试','','selection',1200);
INSERT INTO play_rules(game,play,option_key,odds,min_amount,max_amount,enabled) VALUES('pl3','第一球','4',7,3,500,0);
UPDATE games SET enabled=1,official_draw_url='https://example.org/custom',hours_mode='custom',opens_local='10:11:00' WHERE game='fc3d';
SQL
apply legacy
valid=$("${client[@]}" -N legacy -e "
 SELECT COUNT(*)=3 AND MIN(code)=100000 AND MAX(code)=(SELECT last_code FROM agent_invite_sequence)
 AND SUM(IF(prev IS NULL,code=100000,code-prev BETWEEN 1 AND 100))=3
 AND (SELECT COUNT(*)=296 FROM play_rules WHERE game IN ('fc3d','pl3','ca3d','bingo'))
 AND (SELECT odds=7 AND min_amount=3 AND max_amount=500 AND enabled=0 FROM play_rules WHERE game='pl3' AND play='第一球' AND option_key='4')
 AND (SELECT old_code FROM cq3d_invite_history WHERE agent_id=9)='ABCDEF123456'
 AND (SELECT agent_id FROM agent_members WHERE member_id=1)=9
 AND (SELECT cents FROM demo_orders WHERE member_id=1)=1200
 AND (SELECT enabled AND hours_mode='custom' AND opens_local='10:11:00' AND official_draw_url='https://example.org/custom' FROM games WHERE game='fc3d')
 FROM (SELECT CAST(invite_code AS SIGNED) code,LAG(CAST(invite_code AS SIGNED)) OVER(ORDER BY id) prev FROM agents) codes")
[ "$valid" = 1 ] || { echo "旧库数据保留校验失败"; exit 1; }
"${client[@]}" legacy -e "UPDATE games SET calculation_rules='计算说明',betting_rules='投注说明' WHERE game='fc3d'; UPDATE agent_invite_sequence SET last_code=300000; INSERT INTO game_room_members(game,member_id) VALUES('fc3d',1)"
dump legacy >"$dir/before"
apply legacy
apply legacy
dump legacy >"$dir/after"
diff -q "$dir/before" "$dir/after"
echo "空库、逐版本升级、原数据保留与重复执行验证通过"
if [ "${1:-}" = test ]; then
 "${client[@]}" -e "CREATE DATABASE three_test CHARACTER SET utf8mb4"
 apply three_test
 cd ../../server
 TEST_MYSQL_SOCKET="$socket" node --test tests/*.test.js
fi
